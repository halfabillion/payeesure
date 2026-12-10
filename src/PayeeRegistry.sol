// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title PayeeRegistry
/// @notice On-chain Confirmation of Payee (CoP) registry for tUSD8 invoices on QDay Aevum.
/// Merchants register a display name and a payout address. Names are unique after
/// normalisation (case, spaces and punctuation are ignored), so a lookalike such as
/// "ACME  Ltd." cannot be registered next to "Acme Ltd". Payout changes are time-locked
/// so a stolen merchant key cannot silently redirect money that is already in flight.
contract PayeeRegistry {
    /// @notice Result of a Confirmation of Payee check, modelled on the UK CoP outcomes.
    enum CopResult {
        Unregistered, // no such payee (or deactivated)
        Match, // name matches exactly and the payout address is the registered one
        CloseMatch, // name matches only after normalisation (case / spacing / punctuation)
        NoMatch, // name does not match the registered name
        AddressMismatch // name may match, but the address is not the registered payout
    }

    struct Payee {
        address owner;
        address payout;
        address pendingPayout;
        uint64 pendingEffectiveAt;
        uint64 registeredAt;
        bool active;
        bytes32 nameKey;
        string name;
        string metadataURI;
    }

    uint256 public constant MIN_NAME_LENGTH = 2;
    uint256 public constant MAX_NAME_LENGTH = 64;

    /// @notice Delay before a requested payout change takes effect.
    uint64 public immutable payoutChangeDelay;

    uint256 public payeeCount;
    mapping(uint256 => Payee) private _payees;
    mapping(bytes32 => uint256) public payeeIdByNameKey;

    event PayeeRegistered(uint256 indexed payeeId, address indexed owner, address payout, string name, bytes32 nameKey);
    event PayoutChangeRequested(uint256 indexed payeeId, address indexed currentPayout, address indexed newPayout, uint64 effectiveAt);
    event PayoutChangeCancelled(uint256 indexed payeeId, address indexed cancelledPayout);
    event PayoutChanged(uint256 indexed payeeId, address indexed oldPayout, address indexed newPayout);
    event MetadataUpdated(uint256 indexed payeeId, string metadataURI);
    event PayeeDeactivated(uint256 indexed payeeId);

    error NameLength();
    error NameTaken(uint256 existingPayeeId);
    error ZeroAddress();
    error NotPayeeOwner();
    error UnknownPayee();
    error NoPendingChange();
    error ChangeNotReady(uint64 effectiveAt);

    constructor(uint64 payoutChangeDelay_) {
        payoutChangeDelay = payoutChangeDelay_;
    }

    modifier onlyPayeeOwner(uint256 payeeId) {
        if (_payees[payeeId].owner != msg.sender) revert NotPayeeOwner();
        if (!_payees[payeeId].active) revert UnknownPayee();
        _;
    }

    // ------------------------------------------------------------------ writes

    function register(string calldata name, address payout, string calldata metadataURI)
        external
        returns (uint256 payeeId)
    {
        if (payout == address(0)) revert ZeroAddress();
        uint256 len = bytes(name).length;
        if (len < MIN_NAME_LENGTH || len > MAX_NAME_LENGTH) revert NameLength();
        bytes32 key = nameKeyOf(name);
        if (key == bytes32(0)) revert NameLength();
        uint256 existing = payeeIdByNameKey[key];
        if (existing != 0) revert NameTaken(existing);

        payeeId = ++payeeCount;
        Payee storage p = _payees[payeeId];
        p.owner = msg.sender;
        p.payout = payout;
        p.registeredAt = uint64(block.timestamp);
        p.active = true;
        p.nameKey = key;
        p.name = name;
        p.metadataURI = metadataURI;
        payeeIdByNameKey[key] = payeeId;

        emit PayeeRegistered(payeeId, msg.sender, payout, name, key);
    }

    function requestPayoutChange(uint256 payeeId, address newPayout) external onlyPayeeOwner(payeeId) {
        if (newPayout == address(0)) revert ZeroAddress();
        Payee storage p = _payees[payeeId];
        uint64 effectiveAt = uint64(block.timestamp) + payoutChangeDelay;
        p.pendingPayout = newPayout;
        p.pendingEffectiveAt = effectiveAt;
        emit PayoutChangeRequested(payeeId, p.payout, newPayout, effectiveAt);
    }

    function cancelPayoutChange(uint256 payeeId) external onlyPayeeOwner(payeeId) {
        Payee storage p = _payees[payeeId];
        address pending = p.pendingPayout;
        if (pending == address(0)) revert NoPendingChange();
        p.pendingPayout = address(0);
        p.pendingEffectiveAt = 0;
        emit PayoutChangeCancelled(payeeId, pending);
    }

    function finalizePayoutChange(uint256 payeeId) external onlyPayeeOwner(payeeId) {
        Payee storage p = _payees[payeeId];
        address pending = p.pendingPayout;
        if (pending == address(0)) revert NoPendingChange();
        if (block.timestamp < p.pendingEffectiveAt) revert ChangeNotReady(p.pendingEffectiveAt);
        address old = p.payout;
        p.payout = pending;
        p.pendingPayout = address(0);
        p.pendingEffectiveAt = 0;
        emit PayoutChanged(payeeId, old, pending);
    }

    function setMetadataURI(uint256 payeeId, string calldata metadataURI) external onlyPayeeOwner(payeeId) {
        _payees[payeeId].metadataURI = metadataURI;
        emit MetadataUpdated(payeeId, metadataURI);
    }

    /// @notice Deactivate a payee. The name stays reserved so nobody can re-register it.
    function deactivate(uint256 payeeId) external onlyPayeeOwner(payeeId) {
        _payees[payeeId].active = false;
        emit PayeeDeactivated(payeeId);
    }

    // ------------------------------------------------------------------- reads

    function getPayee(uint256 payeeId) external view returns (Payee memory) {
        return _payees[payeeId];
    }

    function payoutOf(uint256 payeeId) external view returns (address) {
        return _payees[payeeId].payout;
    }

    function ownerOf(uint256 payeeId) external view returns (address) {
        return _payees[payeeId].owner;
    }

    function isActive(uint256 payeeId) public view returns (bool) {
        return _payees[payeeId].active;
    }

    function hasPendingPayoutChange(uint256 payeeId) external view returns (bool) {
        return _payees[payeeId].pendingPayout != address(0);
    }

    /// @notice Look up a payee by name, ignoring case, spacing and punctuation.
    function lookup(string calldata name) external view returns (uint256) {
        return payeeIdByNameKey[nameKeyOf(name)];
    }

    /// @notice Confirmation of Payee: does `expectedName` + `expectedPayout` match payee `payeeId`?
    function check(uint256 payeeId, string calldata expectedName, address expectedPayout)
        public
        view
        returns (CopResult)
    {
        Payee storage p = _payees[payeeId];
        if (!p.active) return CopResult.Unregistered;
        if (expectedPayout != p.payout) return CopResult.AddressMismatch;
        if (keccak256(bytes(expectedName)) == keccak256(bytes(p.name))) return CopResult.Match;
        if (nameKeyOf(expectedName) == p.nameKey) return CopResult.CloseMatch;
        return CopResult.NoMatch;
    }

    /// @notice Normalised name key: ASCII letters lower-cased, digits kept, everything else dropped.
    /// "Acme Ltd", "ACME LTD", "acme-ltd." all map to keccak256("acmeltd").
    /// Non-ASCII bytes are kept as-is so non-Latin names still work (exact bytes).
    function nameKeyOf(string calldata name) public pure returns (bytes32) {
        bytes calldata raw = bytes(name);
        bytes memory out = new bytes(raw.length);
        uint256 n;
        for (uint256 i; i < raw.length; ++i) {
            bytes1 c = raw[i];
            if (c >= 0x41 && c <= 0x5A) {
                out[n++] = bytes1(uint8(c) + 32); // A-Z -> a-z
            } else if ((c >= 0x61 && c <= 0x7A) || (c >= 0x30 && c <= 0x39) || uint8(c) >= 0x80) {
                out[n++] = c;
            }
        }
        if (n == 0) return bytes32(0);
        assembly {
            mstore(out, n)
        }
        return keccak256(out);
    }
}
