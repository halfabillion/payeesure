// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {PayeeRegistry} from "../src/PayeeRegistry.sol";
import {PayeeSureEscrow} from "../src/PayeeSureEscrow.sol";
import {PayeeIdentityView} from "../src/PayeeIdentityView.sol";
import {IERC20} from "../src/interfaces/IERC20.sol";
import {MockUSD8} from "./mocks/MockUSD8.sol";

contract PayeeIdentityViewTest is Test {
    PayeeRegistry reg;
    PayeeSureEscrow esc;
    PayeeIdentityView idv;
    MockUSD8 usd;
    address merchant = makeAddr("merchant");
    address payout = makeAddr("payout");
    address payer = makeAddr("payer");

    function setUp() public {
        usd = new MockUSD8();
        reg = new PayeeRegistry(600);
        esc = new PayeeSureEscrow(IERC20(address(usd)), reg, 300);
        idv = new PayeeIdentityView(reg, esc);
        vm.prank(merchant);
        reg.register('Acme "Quotes" Ltd', payout, "https://acme.example");
        usd.mint(payer, 100e6);
        vm.prank(payer);
        usd.approve(address(esc), type(uint256).max);
    }

    function test_ErcReadSurface() public view {
        assertEq(idv.ownerOf(1), merchant);
        assertEq(idv.balanceOf(merchant), 1);
        assertEq(idv.balanceOf(payer), 0);
        assertEq(idv.totalSupply(), 1);
        assertTrue(idv.locked(1));
        assertTrue(idv.supportsInterface(0x80ac58cd));
        assertTrue(idv.supportsInterface(0xb45a3c0e));
        assertFalse(idv.supportsInterface(0xdeadbeef));
        assertEq(idv.getAgentWallet(1), payout);
    }

    function test_UnknownAgentReverts() public {
        vm.expectRevert(PayeeIdentityView.UnknownAgent.selector);
        idv.ownerOf(2);
        vm.expectRevert(PayeeIdentityView.UnknownAgent.selector);
        idv.agentURI(2);
    }

    function test_NonTransferable() public {
        vm.expectRevert(PayeeIdentityView.NonTransferable.selector);
        idv.transferFrom(merchant, payer, 1);
        vm.expectRevert(PayeeIdentityView.NonTransferable.selector);
        idv.approve(payer, 1);
    }

    function test_MetadataKeys() public view {
        assertEq(abi.decode(idv.getMetadata(1, "agentWallet"), (address)), payout);
        assertEq(string(idv.getMetadata(1, "payeeName")), 'Acme "Quotes" Ltd');
        assertEq(abi.decode(idv.getMetadata(1, "nameKey"), (bytes32)), reg.nameKeyOf("acme quotes ltd"));
        assertEq(idv.getMetadata(1, "unknown-key").length, 0);
    }

    function test_RegistrationJsonEscapedAndHasRegistry() public view {
        string memory j = idv.registrationJson(1);
        assertTrue(_contains(j, '"name":"Acme \\"Quotes\\" Ltd"'));
        assertTrue(_contains(j, "eip8004#registration-v1") || _contains(j, "eip-8004#registration-v1"));
        assertTrue(_contains(j, string.concat('"agentRegistry":"eip155:', vm.toString(block.chainid), ":")));
        assertTrue(_contains(j, '"endpoint":"https://acme.example"'));
        assertTrue(_contains(idv.agentURI(1), "data:application/json;base64,"));
    }

    function test_ReputationTracksSettlement() public {
        vm.startPrank(merchant);
        uint256 a = esc.createInvoice(1, 10e6, uint64(block.timestamp + 1 days), 0);
        uint256 b = esc.createInvoice(1, 20e6, uint64(block.timestamp + 1 days), 0);
        vm.stopPrank();
        vm.startPrank(payer);
        esc.pay(a, 'Acme "Quotes" Ltd', false);
        esc.pay(b, 'Acme "Quotes" Ltd', false);
        esc.recall(b);
        vm.stopPrank();
        vm.warp(block.timestamp + 300);
        esc.release(a);

        (uint64 paid, uint64 released, uint64 recalled, uint128 vol) =
            abi.decode(idv.getMetadata(1, "reputation"), (uint64, uint64, uint64, uint128));
        assertEq(paid, 2);
        assertEq(released, 1);
        assertEq(recalled, 1);
        assertEq(vol, 10e6);
        assertTrue(_contains(idv.registrationJson(1), '"released":1,"recalled":1,"releasedVolume":10000000'));
    }

    function test_Base64DecodesBack() public view {
        string memory uri = idv.agentURI(1);
        bytes memory b = bytes(uri);
        bytes memory payload = new bytes(b.length - 29);
        for (uint256 i; i < payload.length; ++i) payload[i] = b[i + 29];
        // vm.parseJson only accepts decoded JSON, so compare against a reference encoding
        assertEq(string(payload), vm.toBase64(bytes(idv.registrationJson(1))));
    }

    function _contains(string memory h, string memory n) internal pure returns (bool) {
        bytes memory hb = bytes(h);
        bytes memory nb = bytes(n);
        if (nb.length > hb.length) return false;
        for (uint256 i; i <= hb.length - nb.length; ++i) {
            bool ok = true;
            for (uint256 j; j < nb.length; ++j) {
                if (hb[i + j] != nb[j]) {
                    ok = false;
                    break;
                }
            }
            if (ok) return true;
        }
        return false;
    }
}
