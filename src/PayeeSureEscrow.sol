// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "./interfaces/IERC20.sol";
import {PayeeRegistry} from "./PayeeRegistry.sol";

/// @title PayeeSureEscrow
/// @notice tUSD8 invoices that will not silently pay the wrong person.
///  - Every payment runs an on-chain Confirmation of Payee check against PayeeRegistry.
///  - Paid funds sit in a short cooling-off window during which the payer can recall them
///    (the on-chain answer to authorised push payment fraud), then anyone can release them.
///  - A payer can delegate payments to an agent (e.g. an AI accounts-payable assistant)
///    through a scoped session: total budget, per-payment cap, expiry, optional single
///    payee, exact-match-only CoP, and instant revocation.
contract PayeeSureEscrow {
    enum Status {
        None,
        Open,
        Paid, // funds held in escrow during the cooling-off window
        Released,
        Cancelled,
        Recalled
    }

    struct Invoice {
        uint256 payeeId;
        address payout; // payout address snapshot taken when the invoice was issued
        address issuer;
        address payer;
        uint128 amount; // tUSD8 base units (6 decimals)
        uint64 expiresAt;
        uint64 paidAt;
        Status status;
        bytes32 ref; // merchant's invoice reference (e.g. keccak of "INV-0042")
    }

    struct Session {
        address owner; // payer whose tUSD8 allowance the agent spends
        address agent;
        uint256 payeeId; // 0 = any registered payee
        uint128 budget;
        uint128 spent;
        uint128 perPaymentMax;
        uint64 expiresAt;
        bool revoked;
    }

    IERC20 public immutable token;
    PayeeRegistry public immutable registry;
    uint64 public immutable coolingOff;

    /// @notice Settlement record per payee, used as an ERC-8004-style reputation signal.
    struct PayeeStats {
        uint64 paid; // invoices paid into escrow
        uint64 released; // invoices released to the payee
        uint64 recalled; // invoices the payer pulled back during cooling-off
        uint128 releasedVolume; // tUSD8 base units released to the payee
    }

    uint256 public invoiceCount;
    uint256 public sessionCount;
    mapping(uint256 => Invoice) private _invoices;
    mapping(uint256 => Session) private _sessions;
    mapping(uint256 => PayeeStats) private _stats;

    uint256 private _lock = 1;

    event InvoiceCreated(uint256 indexed invoiceId, uint256 indexed payeeId, address indexed payout, uint256 amount, uint64 expiresAt, bytes32 ref);
    event InvoiceCancelled(uint256 indexed invoiceId);
    event InvoicePaid(uint256 indexed invoiceId, address indexed payer, uint256 amount, PayeeRegistry.CopResult cop, uint256 sessionId);
    event InvoiceReleased(uint256 indexed invoiceId, address indexed payout, uint256 amount);
    event InvoiceRecalled(uint256 indexed invoiceId, address indexed payer, uint256 amount);
    event SessionGranted(uint256 indexed sessionId, address indexed owner, address indexed agent, uint256 payeeId, uint256 budget, uint256 perPaymentMax, uint64 expiresAt);
    event SessionRevoked(uint256 indexed sessionId);

    error Reentrancy();
    error ZeroAmount();
    error BadExpiry();
    error NotPayeeOwner();
    error InactivePayee();
    error NotOpen();
    error NotPaid();
    error Expired();
    error CopFailed(PayeeRegistry.CopResult result);
    error CloseMatchNotAcknowledged();
    error CoolingOffActive(uint64 releasableAt);
    error CoolingOffOver();
    error NotPayer();
    error NotIssuer();
    error NotAgent();
    error NotSessionOwner();
    error SessionInactive();
    error OverPerPaymentCap();
    error OverBudget();
    error PayeeNotAllowed();
    error ZeroAddress();
    error TransferFailed();

    modifier nonReentrant() {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    constructor(IERC20 token_, PayeeRegistry registry_, uint64 coolingOff_) {
        if (address(token_) == address(0) || address(registry_) == address(0)) revert ZeroAddress();
        token = token_;
        registry = registry_;
        coolingOff = coolingOff_;
    }

    // ----------------------------------------------------------------- invoices

    /// @notice Issue an invoice. Only the payee's owner can issue invoices for that payee.
    function createInvoice(uint256 payeeId, uint128 amount, uint64 expiresAt, bytes32 ref)
        external
        returns (uint256 invoiceId)
    {
        if (amount == 0) revert ZeroAmount();
        if (expiresAt <= block.timestamp) revert BadExpiry();
        if (!registry.isActive(payeeId)) revert InactivePayee();
        if (registry.ownerOf(payeeId) != msg.sender) revert NotPayeeOwner();

        address payout = registry.payoutOf(payeeId);
        invoiceId = ++invoiceCount;
        _invoices[invoiceId] = Invoice({
            payeeId: payeeId,
            payout: payout,
            issuer: msg.sender,
            payer: address(0),
            amount: amount,
            expiresAt: expiresAt,
            paidAt: 0,
            status: Status.Open,
            ref: ref
        });
        emit InvoiceCreated(invoiceId, payeeId, payout, amount, expiresAt, ref);
    }

    function cancelInvoice(uint256 invoiceId) external {
        Invoice storage inv = _invoices[invoiceId];
        if (inv.status != Status.Open) revert NotOpen();
        if (inv.issuer != msg.sender) revert NotIssuer();
        inv.status = Status.Cancelled;
        emit InvoiceCancelled(invoiceId);
    }

    /// @notice Pay an invoice yourself. `expectedName` is the name the payer believes they are paying.
    /// Exact match pays; a close match pays only with `acknowledgeCloseMatch`; anything else reverts.
    function pay(uint256 invoiceId, string calldata expectedName, bool acknowledgeCloseMatch) external nonReentrant {
        Invoice storage inv = _invoices[invoiceId];
        PayeeRegistry.CopResult cop = _preflight(inv, expectedName);
        if (cop == PayeeRegistry.CopResult.CloseMatch && !acknowledgeCloseMatch) revert CloseMatchNotAcknowledged();
        _collect(inv, invoiceId, msg.sender, cop, 0);
    }

    /// @notice Agent pays an invoice inside a scoped session. Only exact CoP matches are allowed.
    function payAsAgent(uint256 sessionId, uint256 invoiceId, string calldata expectedName) external nonReentrant {
        Session storage s = _sessions[sessionId];
        if (s.agent != msg.sender) revert NotAgent();
        if (s.revoked || block.timestamp >= s.expiresAt) revert SessionInactive();

        Invoice storage inv = _invoices[invoiceId];
        PayeeRegistry.CopResult cop = _preflight(inv, expectedName);
        if (cop != PayeeRegistry.CopResult.Match) revert CopFailed(cop);
        if (s.payeeId != 0 && s.payeeId != inv.payeeId) revert PayeeNotAllowed();
        if (inv.amount > s.perPaymentMax) revert OverPerPaymentCap();
        if (uint256(s.spent) + inv.amount > s.budget) revert OverBudget();

        s.spent += inv.amount;
        _collect(inv, invoiceId, s.owner, cop, sessionId);
    }

    /// @notice After the cooling-off window anyone can push held funds to the invoice's payout address.
    function release(uint256 invoiceId) external nonReentrant {
        Invoice storage inv = _invoices[invoiceId];
        if (inv.status != Status.Paid) revert NotPaid();
        uint64 releasableAt = inv.paidAt + coolingOff;
        if (block.timestamp < releasableAt) revert CoolingOffActive(releasableAt);
        inv.status = Status.Released;
        PayeeStats storage st = _stats[inv.payeeId];
        st.released += 1;
        st.releasedVolume += inv.amount;
        _send(inv.payout, inv.amount);
        emit InvoiceReleased(invoiceId, inv.payout, inv.amount);
    }

    /// @notice Payer pulls the money back during the cooling-off window.
    function recall(uint256 invoiceId) external nonReentrant {
        Invoice storage inv = _invoices[invoiceId];
        if (inv.status != Status.Paid) revert NotPaid();
        if (inv.payer != msg.sender) revert NotPayer();
        if (block.timestamp >= inv.paidAt + coolingOff) revert CoolingOffOver();
        inv.status = Status.Recalled;
        _stats[inv.payeeId].recalled += 1;
        _send(inv.payer, inv.amount);
        emit InvoiceRecalled(invoiceId, inv.payer, inv.amount);
    }

    // ----------------------------------------------------------------- sessions

    /// @notice Let `agent` pay invoices from your tUSD8 allowance within strict limits.
    /// You must also `approve` this contract on tUSD8 for at least `budget`.
    function grantSession(address agent, uint256 payeeId, uint128 budget, uint128 perPaymentMax, uint64 expiresAt)
        external
        returns (uint256 sessionId)
    {
        if (agent == address(0)) revert ZeroAddress();
        if (budget == 0 || perPaymentMax == 0) revert ZeroAmount();
        if (expiresAt <= block.timestamp) revert BadExpiry();
        if (payeeId != 0 && !registry.isActive(payeeId)) revert InactivePayee();
        sessionId = ++sessionCount;
        _sessions[sessionId] = Session({
            owner: msg.sender,
            agent: agent,
            payeeId: payeeId,
            budget: budget,
            spent: 0,
            perPaymentMax: perPaymentMax,
            expiresAt: expiresAt,
            revoked: false
        });
        emit SessionGranted(sessionId, msg.sender, agent, payeeId, budget, perPaymentMax, expiresAt);
    }

    function revokeSession(uint256 sessionId) external {
        Session storage s = _sessions[sessionId];
        if (s.owner != msg.sender) revert NotSessionOwner();
        s.revoked = true;
        emit SessionRevoked(sessionId);
    }

    // -------------------------------------------------------------------- reads

    function getInvoice(uint256 invoiceId) external view returns (Invoice memory) {
        return _invoices[invoiceId];
    }

    function getSession(uint256 sessionId) external view returns (Session memory) {
        return _sessions[sessionId];
    }

    function payeeStats(uint256 payeeId) external view returns (PayeeStats memory) {
        return _stats[payeeId];
    }

    function sessionRemaining(uint256 sessionId) external view returns (uint256) {
        Session storage s = _sessions[sessionId];
        if (s.revoked || block.timestamp >= s.expiresAt) return 0;
        return s.budget - s.spent;
    }

    /// @notice Preview the CoP outcome a payer would get for an invoice, without paying.
    function preview(uint256 invoiceId, string calldata expectedName) external view returns (PayeeRegistry.CopResult) {
        Invoice storage inv = _invoices[invoiceId];
        return registry.check(inv.payeeId, expectedName, inv.payout);
    }

    // ----------------------------------------------------------------- internal

    function _preflight(Invoice storage inv, string calldata expectedName)
        internal
        view
        returns (PayeeRegistry.CopResult cop)
    {
        if (inv.status != Status.Open) revert NotOpen();
        if (block.timestamp >= inv.expiresAt) revert Expired();
        // Checked against the payout snapshot: if the merchant's payout changed after the
        // invoice was issued, the check returns AddressMismatch and the payment is refused.
        cop = registry.check(inv.payeeId, expectedName, inv.payout);
        if (cop != PayeeRegistry.CopResult.Match && cop != PayeeRegistry.CopResult.CloseMatch) revert CopFailed(cop);
    }

    function _collect(Invoice storage inv, uint256 invoiceId, address from, PayeeRegistry.CopResult cop, uint256 sessionId)
        internal
    {
        inv.status = Status.Paid;
        inv.payer = from;
        inv.paidAt = uint64(block.timestamp);
        _stats[inv.payeeId].paid += 1;
        if (!_safeTransferFrom(from, address(this), inv.amount)) revert TransferFailed();
        emit InvoicePaid(invoiceId, from, inv.amount, cop, sessionId);
    }

    function _send(address to, uint256 amount) internal {
        (bool ok, bytes memory data) = address(token).call(abi.encodeCall(IERC20.transfer, (to, amount)));
        if (!ok || (data.length != 0 && !abi.decode(data, (bool)))) revert TransferFailed();
    }

    function _safeTransferFrom(address from, address to, uint256 amount) internal returns (bool) {
        (bool ok, bytes memory data) =
            address(token).call(abi.encodeCall(IERC20.transferFrom, (from, to, amount)));
        return ok && (data.length == 0 || abi.decode(data, (bool)));
    }
}
