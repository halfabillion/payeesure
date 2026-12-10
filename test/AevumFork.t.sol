// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {PayeeRegistry} from "../src/PayeeRegistry.sol";
import {PayeeSureEscrow} from "../src/PayeeSureEscrow.sol";
import {IERC20} from "../src/interfaces/IERC20.sol";

/// @notice Runs the full flow against a fork of Aevum Testnet with the real tUSD8.
/// Skipped unless AEVUM_FORK=1 (needs network access to https://rpc-test.qday.info).
contract AevumForkTest is Test {
    address constant TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483;

    function test_ForkFlowWithRealTUSD8() public {
        if (!vm.envOr("AEVUM_FORK", false)) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork("https://rpc-test.qday.info");
        assertEq(block.chainid, 44005);
        IERC20 usd = IERC20(TUSD8);
        assertEq(usd.decimals(), 6);

        address merchant = makeAddr("merchant");
        address payer = makeAddr("payer");
        PayeeRegistry reg = new PayeeRegistry(600);
        PayeeSureEscrow esc = new PayeeSureEscrow(usd, reg, 300);

        vm.prank(merchant);
        reg.register("Acme Ltd", merchant, "");
        vm.prank(merchant);
        uint256 id = esc.createInvoice(1, 50e6, uint64(block.timestamp + 1 days), keccak256("INV-1"));

        deal(TUSD8, payer, 100e6);
        vm.startPrank(payer);
        (bool ok,) = TUSD8.call(abi.encodeWithSignature("approve(address,uint256)", address(esc), 50e6));
        assertTrue(ok);
        esc.pay(id, "Acme Ltd", false);
        vm.stopPrank();
        assertEq(usd.balanceOf(address(esc)), 50e6);

        vm.warp(block.timestamp + 300);
        esc.release(id);
        assertEq(usd.balanceOf(merchant), 50e6);
    }
}
