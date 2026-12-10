// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {PayeeRegistry} from "../src/PayeeRegistry.sol";
import {PayeeSureEscrow} from "../src/PayeeSureEscrow.sol";
import {PayeeIdentityView} from "../src/PayeeIdentityView.sol";
import {IERC20} from "../src/interfaces/IERC20.sol";

/// @notice Deploys PayeeSure to QDay Aevum Testnet (chain 44005) against the official tUSD8.
/// Env: TUSD8 (default official address), PAYOUT_DELAY (seconds, default 600),
///      COOLING_OFF (seconds, default 300), PRIVATE_KEY (optional; testnet-only key, read from env). Short defaults keep the live demo watchable.
contract Deploy is Script {
    address constant OFFICIAL_TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483;
    uint256 constant AEVUM_TESTNET = 44005;

    function run() external returns (PayeeRegistry reg, PayeeSureEscrow esc, PayeeIdentityView idv) {
        require(block.chainid == AEVUM_TESTNET, "PayeeSure: refusing to deploy outside Aevum Testnet 44005");
        address token = vm.envOr("TUSD8", OFFICIAL_TUSD8);
        uint64 payoutDelay = uint64(vm.envOr("PAYOUT_DELAY", uint256(600)));
        uint64 coolingOff = uint64(vm.envOr("COOLING_OFF", uint256(300)));
        require(IERC20(token).decimals() == 6, "PayeeSure: expected 6-decimal tUSD8");

        uint256 pk = vm.envOr("PRIVATE_KEY", uint256(0));
        if (pk != 0) vm.startBroadcast(pk);
        else vm.startBroadcast();
        reg = new PayeeRegistry(payoutDelay);
        esc = new PayeeSureEscrow(IERC20(token), reg, coolingOff);
        idv = new PayeeIdentityView(reg, esc);
        vm.stopBroadcast();

        console2.log("PayeeRegistry   ", address(reg));
        console2.log("PayeeSureEscrow ", address(esc));
        console2.log("PayeeIdentityView", address(idv));
        console2.log("tUSD8           ", token);
    }
}
