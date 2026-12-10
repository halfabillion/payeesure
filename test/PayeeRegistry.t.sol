// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {PayeeRegistry} from "../src/PayeeRegistry.sol";

contract PayeeRegistryTest is Test {
    PayeeRegistry reg;
    address merchant = makeAddr("merchant");
    address payout = makeAddr("payout");
    address attacker = makeAddr("attacker");
    uint64 constant DELAY = 1 days;

    function setUp() public {
        reg = new PayeeRegistry(DELAY);
        vm.prank(merchant);
        reg.register("Acme Ltd", payout, "ipfs://acme");
    }

    function test_RegisterStoresPayee() public view {
        PayeeRegistry.Payee memory p = reg.getPayee(1);
        assertEq(p.owner, merchant);
        assertEq(p.payout, payout);
        assertEq(p.name, "Acme Ltd");
        assertTrue(p.active);
        assertEq(reg.payeeCount(), 1);
    }

    function test_NameKeyNormalises() public view {
        bytes32 k = reg.nameKeyOf("Acme Ltd");
        assertEq(reg.nameKeyOf("ACME LTD"), k);
        assertEq(reg.nameKeyOf("  acme-ltd. "), k);
        assertTrue(reg.nameKeyOf("Acme Ltd 2") != k);
        assertEq(reg.nameKeyOf("--- "), bytes32(0));
    }

    function test_LookalikeCannotRegister() public {
        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(PayeeRegistry.NameTaken.selector, 1));
        reg.register("ACME  Ltd.", attacker, "");
    }

    function test_RejectsBadNames() public {
        vm.expectRevert(PayeeRegistry.NameLength.selector);
        reg.register("A", payout, "");
        vm.expectRevert(PayeeRegistry.NameLength.selector);
        reg.register("!!!!", payout, "");
        vm.expectRevert(PayeeRegistry.NameLength.selector);
        reg.register(string(new bytes(65)), payout, "");
        vm.expectRevert(PayeeRegistry.ZeroAddress.selector);
        reg.register("Bravo", address(0), "");
    }

    function test_CheckOutcomes() public view {
        assertEq(uint8(reg.check(1, "Acme Ltd", payout)), uint8(PayeeRegistry.CopResult.Match));
        assertEq(uint8(reg.check(1, "acme ltd", payout)), uint8(PayeeRegistry.CopResult.CloseMatch));
        assertEq(uint8(reg.check(1, "Acme Limited", payout)), uint8(PayeeRegistry.CopResult.NoMatch));
        assertEq(uint8(reg.check(1, "Acme Ltd", attacker)), uint8(PayeeRegistry.CopResult.AddressMismatch));
        assertEq(uint8(reg.check(2, "Acme Ltd", payout)), uint8(PayeeRegistry.CopResult.Unregistered));
    }

    function test_LookupIgnoresCase() public view {
        assertEq(reg.lookup("acme LTD"), 1);
        assertEq(reg.lookup("Nobody"), 0);
    }

    function test_PayoutChangeIsTimeLocked() public {
        address newPayout = makeAddr("newPayout");
        vm.prank(merchant);
        reg.requestPayoutChange(1, newPayout);
        assertTrue(reg.hasPendingPayoutChange(1));
        assertEq(reg.payoutOf(1), payout);

        vm.prank(merchant);
        vm.expectRevert(abi.encodeWithSelector(PayeeRegistry.ChangeNotReady.selector, uint64(block.timestamp + DELAY)));
        reg.finalizePayoutChange(1);

        vm.warp(block.timestamp + DELAY);
        vm.prank(merchant);
        reg.finalizePayoutChange(1);
        assertEq(reg.payoutOf(1), newPayout);
        assertFalse(reg.hasPendingPayoutChange(1));
    }

    function test_CancelPayoutChange() public {
        vm.startPrank(merchant);
        reg.requestPayoutChange(1, attacker);
        reg.cancelPayoutChange(1);
        vm.expectRevert(PayeeRegistry.NoPendingChange.selector);
        reg.finalizePayoutChange(1);
        vm.stopPrank();
        assertEq(reg.payoutOf(1), payout);
    }

    function test_OnlyOwnerManagesPayee() public {
        vm.startPrank(attacker);
        vm.expectRevert(PayeeRegistry.NotPayeeOwner.selector);
        reg.requestPayoutChange(1, attacker);
        vm.expectRevert(PayeeRegistry.NotPayeeOwner.selector);
        reg.setMetadataURI(1, "x");
        vm.expectRevert(PayeeRegistry.NotPayeeOwner.selector);
        reg.deactivate(1);
        vm.stopPrank();
    }

    function test_DeactivateKeepsNameReserved() public {
        vm.prank(merchant);
        reg.deactivate(1);
        assertEq(uint8(reg.check(1, "Acme Ltd", payout)), uint8(PayeeRegistry.CopResult.Unregistered));
        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(PayeeRegistry.NameTaken.selector, 1));
        reg.register("Acme Ltd", attacker, "");
    }

    function testFuzz_CaseVariantsCloseMatch(uint8 flipMask) public view {
        bytes memory n = bytes("acme ltd");
        for (uint256 i; i < n.length; ++i) {
            if ((flipMask >> (i % 8)) & 1 == 1 && n[i] >= 0x61 && n[i] <= 0x7A) n[i] = bytes1(uint8(n[i]) - 32);
        }
        PayeeRegistry.CopResult r = reg.check(1, string(n), payout);
        assertTrue(r == PayeeRegistry.CopResult.Match || r == PayeeRegistry.CopResult.CloseMatch);
    }
}
