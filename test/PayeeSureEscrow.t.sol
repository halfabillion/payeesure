// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {PayeeRegistry} from "../src/PayeeRegistry.sol";
import {PayeeSureEscrow} from "../src/PayeeSureEscrow.sol";
import {IERC20} from "../src/interfaces/IERC20.sol";
import {MockUSD8} from "./mocks/MockUSD8.sol";

contract PayeeSureEscrowTest is Test {
    PayeeRegistry reg;
    PayeeSureEscrow esc;
    MockUSD8 usd;

    address merchant = makeAddr("merchant");
    address payout = makeAddr("payout");
    address payer = makeAddr("payer");
    address agent = makeAddr("agent");
    address attacker = makeAddr("attacker");

    uint64 constant COOL = 1 hours;
    uint128 constant FIFTY = 50e6; // 50 tUSD8 (6 decimals)

    function setUp() public {
        usd = new MockUSD8();
        reg = new PayeeRegistry(1 days);
        esc = new PayeeSureEscrow(IERC20(address(usd)), reg, COOL);
        vm.prank(merchant);
        reg.register("Acme Ltd", payout, "");
        usd.mint(payer, 1_000e6);
        vm.prank(payer);
        usd.approve(address(esc), type(uint256).max);
    }

    function _invoice(uint128 amount) internal returns (uint256 id) {
        vm.prank(merchant);
        id = esc.createInvoice(1, amount, uint64(block.timestamp + 7 days), keccak256("INV-0001"));
    }

    // ------------------------------------------------------------ invoices

    function test_CreateInvoiceSnapshotsPayout() public {
        uint256 id = _invoice(FIFTY);
        PayeeSureEscrow.Invoice memory inv = esc.getInvoice(id);
        assertEq(inv.payout, payout);
        assertEq(inv.amount, FIFTY);
        assertEq(uint8(inv.status), uint8(PayeeSureEscrow.Status.Open));
    }

    function test_OnlyPayeeOwnerCanInvoice() public {
        vm.prank(attacker);
        vm.expectRevert(PayeeSureEscrow.NotPayeeOwner.selector);
        esc.createInvoice(1, FIFTY, uint64(block.timestamp + 1 days), 0);
    }

    function test_CreateInvoiceValidation() public {
        vm.startPrank(merchant);
        vm.expectRevert(PayeeSureEscrow.ZeroAmount.selector);
        esc.createInvoice(1, 0, uint64(block.timestamp + 1 days), 0);
        vm.expectRevert(PayeeSureEscrow.BadExpiry.selector);
        esc.createInvoice(1, FIFTY, uint64(block.timestamp), 0);
        vm.expectRevert(PayeeSureEscrow.InactivePayee.selector);
        esc.createInvoice(9, FIFTY, uint64(block.timestamp + 1 days), 0);
        vm.stopPrank();
    }

    function test_MatchPaysThenReleasesAfterCoolingOff() public {
        uint256 id = _invoice(FIFTY);
        vm.prank(payer);
        esc.pay(id, "Acme Ltd", false);
        assertEq(usd.balanceOf(address(esc)), FIFTY);
        assertEq(usd.balanceOf(payer), 1_000e6 - FIFTY);

        vm.expectRevert(abi.encodeWithSelector(PayeeSureEscrow.CoolingOffActive.selector, uint64(block.timestamp + COOL)));
        esc.release(id);

        vm.warp(block.timestamp + COOL);
        vm.prank(attacker); // anyone may trigger release; funds can only go to the snapshot payout
        esc.release(id);
        assertEq(usd.balanceOf(payout), FIFTY);
        assertEq(uint8(esc.getInvoice(id).status), uint8(PayeeSureEscrow.Status.Released));
    }

    function test_MismatchBlocksPaymentAndMovesNothing() public {
        uint256 id = _invoice(FIFTY);
        vm.prank(payer);
        vm.expectRevert(abi.encodeWithSelector(PayeeSureEscrow.CopFailed.selector, PayeeRegistry.CopResult.NoMatch));
        esc.pay(id, "Acme Limited", true);
        assertEq(usd.balanceOf(payer), 1_000e6);
        assertEq(usd.balanceOf(address(esc)), 0);
    }

    function test_CloseMatchNeedsAcknowledgement() public {
        uint256 id = _invoice(FIFTY);
        vm.startPrank(payer);
        vm.expectRevert(PayeeSureEscrow.CloseMatchNotAcknowledged.selector);
        esc.pay(id, "ACME LTD", false);
        esc.pay(id, "ACME LTD", true);
        vm.stopPrank();
        assertEq(uint8(esc.getInvoice(id).status), uint8(PayeeSureEscrow.Status.Paid));
    }

    function test_PayoutChangeAfterInvoiceBlocksPayment() public {
        uint256 id = _invoice(FIFTY);
        vm.startPrank(merchant);
        reg.requestPayoutChange(1, attacker);
        vm.warp(block.timestamp + 1 days);
        reg.finalizePayoutChange(1);
        vm.stopPrank();

        vm.prank(payer);
        vm.expectRevert(abi.encodeWithSelector(PayeeSureEscrow.CopFailed.selector, PayeeRegistry.CopResult.AddressMismatch));
        esc.pay(id, "Acme Ltd", false);
    }

    function test_PreviewShowsOutcome() public {
        uint256 id = _invoice(FIFTY);
        assertEq(uint8(esc.preview(id, "Acme Ltd")), uint8(PayeeRegistry.CopResult.Match));
        assertEq(uint8(esc.preview(id, "acme ltd")), uint8(PayeeRegistry.CopResult.CloseMatch));
        assertEq(uint8(esc.preview(id, "Acne Ltd")), uint8(PayeeRegistry.CopResult.NoMatch));
    }

    function test_RecallWithinCoolingOff() public {
        uint256 id = _invoice(FIFTY);
        vm.prank(payer);
        esc.pay(id, "Acme Ltd", false);

        vm.prank(attacker);
        vm.expectRevert(PayeeSureEscrow.NotPayer.selector);
        esc.recall(id);

        vm.prank(payer);
        esc.recall(id);
        assertEq(usd.balanceOf(payer), 1_000e6);
        assertEq(uint8(esc.getInvoice(id).status), uint8(PayeeSureEscrow.Status.Recalled));

        vm.expectRevert(PayeeSureEscrow.NotPaid.selector);
        esc.release(id);
    }

    function test_NoRecallAfterCoolingOff() public {
        uint256 id = _invoice(FIFTY);
        vm.prank(payer);
        esc.pay(id, "Acme Ltd", false);
        vm.warp(block.timestamp + COOL);
        vm.prank(payer);
        vm.expectRevert(PayeeSureEscrow.CoolingOffOver.selector);
        esc.recall(id);
    }

    function test_CannotPayTwiceOrExpiredOrCancelled() public {
        uint256 id = _invoice(FIFTY);
        vm.startPrank(payer);
        esc.pay(id, "Acme Ltd", false);
        vm.expectRevert(PayeeSureEscrow.NotOpen.selector);
        esc.pay(id, "Acme Ltd", false);
        vm.stopPrank();

        uint256 id2 = _invoice(FIFTY);
        vm.warp(block.timestamp + 7 days);
        vm.prank(payer);
        vm.expectRevert(PayeeSureEscrow.Expired.selector);
        esc.pay(id2, "Acme Ltd", false);

        uint256 id3 = _invoice(FIFTY);
        vm.prank(attacker);
        vm.expectRevert(PayeeSureEscrow.NotIssuer.selector);
        esc.cancelInvoice(id3);
        vm.prank(merchant);
        esc.cancelInvoice(id3);
        vm.prank(payer);
        vm.expectRevert(PayeeSureEscrow.NotOpen.selector);
        esc.pay(id3, "Acme Ltd", false);
    }

    function test_InsufficientAllowanceReverts() public {
        uint256 id = _invoice(FIFTY);
        address broke = makeAddr("broke");
        vm.prank(broke);
        vm.expectRevert();
        esc.pay(id, "Acme Ltd", false);
    }

    // ------------------------------------------------------------ sessions

    function _session(uint256 payeeId, uint128 budget, uint128 perMax) internal returns (uint256 sid) {
        vm.prank(payer);
        sid = esc.grantSession(agent, payeeId, budget, perMax, uint64(block.timestamp + 1 days));
    }

    function test_AgentPaysWithinSession() public {
        uint256 sid = _session(1, 100e6, 60e6);
        uint256 id = _invoice(FIFTY);
        vm.prank(agent);
        esc.payAsAgent(sid, id, "Acme Ltd");
        PayeeSureEscrow.Invoice memory inv = esc.getInvoice(id);
        assertEq(inv.payer, payer); // owner pays and keeps the recall right
        assertEq(esc.sessionRemaining(sid), 50e6);

        vm.prank(payer);
        esc.recall(id); // owner can claw back an agent payment during cooling-off
        assertEq(usd.balanceOf(payer), 1_000e6);
    }

    function test_AgentCapsEnforced() public {
        uint256 sid = _session(0, 80e6, 40e6);
        uint256 big = _invoice(FIFTY);
        vm.prank(agent);
        vm.expectRevert(PayeeSureEscrow.OverPerPaymentCap.selector);
        esc.payAsAgent(sid, big, "Acme Ltd");

        uint256 a = _invoice(40e6);
        uint256 b = _invoice(40e6);
        uint256 c = _invoice(1e6);
        vm.startPrank(agent);
        esc.payAsAgent(sid, a, "Acme Ltd");
        esc.payAsAgent(sid, b, "Acme Ltd");
        vm.expectRevert(PayeeSureEscrow.OverBudget.selector);
        esc.payAsAgent(sid, c, "Acme Ltd");
        vm.stopPrank();
    }

    function test_AgentNeedsExactMatch() public {
        uint256 sid = _session(0, 100e6, 100e6);
        uint256 id = _invoice(FIFTY);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(PayeeSureEscrow.CopFailed.selector, PayeeRegistry.CopResult.CloseMatch));
        esc.payAsAgent(sid, id, "acme ltd");
    }

    function test_AgentPayeeAllowList() public {
        address other = makeAddr("other");
        vm.prank(other);
        reg.register("Bravo Supplies", other, "");
        vm.prank(other);
        uint256 id = esc.createInvoice(2, FIFTY, uint64(block.timestamp + 1 days), 0);

        uint256 sid = _session(1, 100e6, 100e6);
        vm.prank(agent);
        vm.expectRevert(PayeeSureEscrow.PayeeNotAllowed.selector);
        esc.payAsAgent(sid, id, "Bravo Supplies");
    }

    function test_RevokeAndExpiryStopAgent() public {
        uint256 sid = _session(0, 100e6, 100e6);
        uint256 id = _invoice(FIFTY);

        vm.prank(attacker);
        vm.expectRevert(PayeeSureEscrow.NotAgent.selector);
        esc.payAsAgent(sid, id, "Acme Ltd");

        vm.prank(attacker);
        vm.expectRevert(PayeeSureEscrow.NotSessionOwner.selector);
        esc.revokeSession(sid);

        vm.prank(payer);
        esc.revokeSession(sid);
        assertEq(esc.sessionRemaining(sid), 0);
        vm.prank(agent);
        vm.expectRevert(PayeeSureEscrow.SessionInactive.selector);
        esc.payAsAgent(sid, id, "Acme Ltd");

        uint256 sid2 = _session(0, 100e6, 100e6);
        vm.warp(block.timestamp + 1 days);
        vm.prank(agent);
        vm.expectRevert(PayeeSureEscrow.SessionInactive.selector);
        esc.payAsAgent(sid2, id, "Acme Ltd");
    }

    function test_GrantSessionValidation() public {
        vm.startPrank(payer);
        vm.expectRevert(PayeeSureEscrow.ZeroAddress.selector);
        esc.grantSession(address(0), 0, 1, 1, uint64(block.timestamp + 1));
        vm.expectRevert(PayeeSureEscrow.ZeroAmount.selector);
        esc.grantSession(agent, 0, 0, 1, uint64(block.timestamp + 1));
        vm.expectRevert(PayeeSureEscrow.BadExpiry.selector);
        esc.grantSession(agent, 0, 1, 1, uint64(block.timestamp));
        vm.expectRevert(PayeeSureEscrow.InactivePayee.selector);
        esc.grantSession(agent, 7, 1, 1, uint64(block.timestamp + 1));
        vm.stopPrank();
    }

    function testFuzz_EscrowConservesFunds(uint128 amount, bool doRecall) public {
        amount = uint128(bound(amount, 1, 1_000e6));
        uint256 id = _invoice(amount);
        vm.prank(payer);
        esc.pay(id, "Acme Ltd", false);
        if (doRecall) {
            vm.prank(payer);
            esc.recall(id);
        } else {
            vm.warp(block.timestamp + COOL);
            esc.release(id);
        }
        assertEq(usd.balanceOf(payer) + usd.balanceOf(payout) + usd.balanceOf(address(esc)), 1_000e6);
        assertEq(usd.balanceOf(address(esc)), 0);
    }
}
