// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PayeeRegistry} from "./PayeeRegistry.sol";
import {PayeeSureEscrow} from "./PayeeSureEscrow.sol";
import {Base64} from "./lib/Base64.sol";

/// @title PayeeIdentityView
/// @notice Read-only, ERC-8004-style identity view over PayeeRegistry.
/// Every registered payee is exposed as a non-transferable ERC-721 identity (agentId = payeeId)
/// whose agentURI is a fully on-chain ERC-8004 registration file (data:application/json;base64).
/// `getMetadata` / `getAgentWallet` follow the ERC-8004 Identity Registry read surface, and the
/// "reputation" key exposes settlement history from PayeeSureEscrow (paid / released / recalled).
///
/// It is a *view*: it mints nothing and emits no Transfer events, and the payout ("agentWallet")
/// is governed by PayeeRegistry's time-locked change flow, not by ERC-8004's signature flow.
/// When QDay ships an official ERC-8004 registry on Aevum, payees can be mirrored into it.
contract PayeeIdentityView {
    PayeeRegistry public immutable registry;
    PayeeSureEscrow public immutable escrow;

    string public constant name = "PayeeSure Payee Identity";
    string public constant symbol = "PAYEE";

    error NonTransferable();
    error UnknownAgent();

    constructor(PayeeRegistry registry_, PayeeSureEscrow escrow_) {
        registry = registry_;
        escrow = escrow_;
    }

    // ------------------------------------------------------------ ERC-165

    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == 0x01ffc9a7 // ERC-165
            || id == 0x80ac58cd // ERC-721
            || id == 0x5b5e139f // ERC-721 Metadata
            || id == 0xb45a3c0e; // ERC-5192 (locked / soulbound)
    }

    // ------------------------------------------------------------ ERC-721 read surface

    function ownerOf(uint256 agentId) public view returns (address owner) {
        owner = registry.ownerOf(agentId);
        if (owner == address(0)) revert UnknownAgent();
    }

    /// @dev O(n) over payees; fine for a testnet view, use events/indexer at scale.
    function balanceOf(address owner) external view returns (uint256 n) {
        uint256 count = registry.payeeCount();
        for (uint256 i = 1; i <= count; ++i) {
            if (registry.ownerOf(i) == owner) ++n;
        }
    }

    function totalSupply() external view returns (uint256) {
        return registry.payeeCount();
    }

    function locked(uint256 agentId) external view returns (bool) {
        ownerOf(agentId);
        return true;
    }

    function getApproved(uint256) external pure returns (address) {
        return address(0);
    }

    function isApprovedForAll(address, address) external pure returns (bool) {
        return false;
    }

    function approve(address, uint256) external pure {
        revert NonTransferable();
    }

    function setApprovalForAll(address, bool) external pure {
        revert NonTransferable();
    }

    function transferFrom(address, address, uint256) external pure {
        revert NonTransferable();
    }

    function safeTransferFrom(address, address, uint256) external pure {
        revert NonTransferable();
    }

    function safeTransferFrom(address, address, uint256, bytes calldata) external pure {
        revert NonTransferable();
    }

    // ------------------------------------------------------------ ERC-8004 identity read surface

    /// @notice ERC-8004 agentRegistry identifier: eip155:{chainId}:{this}.
    function agentRegistry() public view returns (string memory) {
        return string.concat("eip155:", _u(block.chainid), ":", _addr(address(this)));
    }

    function getAgentWallet(uint256 agentId) external view returns (address) {
        ownerOf(agentId);
        return registry.payoutOf(agentId);
    }

    /// @notice Keys: agentWallet, payeeName, nameKey, pendingPayout, metadataURI, reputation, active.
    function getMetadata(uint256 agentId, string calldata key) external view returns (bytes memory) {
        ownerOf(agentId);
        PayeeRegistry.Payee memory p = registry.getPayee(agentId);
        bytes32 k = keccak256(bytes(key));
        if (k == keccak256("agentWallet")) return abi.encode(p.payout);
        if (k == keccak256("payeeName")) return bytes(p.name);
        if (k == keccak256("nameKey")) return abi.encode(p.nameKey);
        if (k == keccak256("pendingPayout")) return abi.encode(p.pendingPayout, p.pendingEffectiveAt);
        if (k == keccak256("metadataURI")) return bytes(p.metadataURI);
        if (k == keccak256("active")) return abi.encode(p.active);
        if (k == keccak256("reputation")) {
            PayeeSureEscrow.PayeeStats memory s = escrow.payeeStats(agentId);
            return abi.encode(s.paid, s.released, s.recalled, s.releasedVolume);
        }
        return "";
    }

    function tokenURI(uint256 agentId) external view returns (string memory) {
        return agentURI(agentId);
    }

    /// @notice ERC-8004 registration file, fully on-chain.
    function agentURI(uint256 agentId) public view returns (string memory) {
        ownerOf(agentId);
        return string.concat("data:application/json;base64,", Base64.encode(bytes(registrationJson(agentId))));
    }

    function registrationJson(uint256 agentId) public view returns (string memory) {
        PayeeRegistry.Payee memory p = registry.getPayee(agentId);
        PayeeSureEscrow.PayeeStats memory s = escrow.payeeStats(agentId);
        string memory services = bytes(p.metadataURI).length == 0
            ? "[]"
            : string.concat('[{"name":"web","endpoint":"', _esc(p.metadataURI), '"}]');
        string memory head = string.concat(
            '{"type":"https://eips.ethereum.org/EIPS/eip-8004#registration-v1","name":"',
            _esc(p.name),
            '","description":"PayeeSure registered payee on QDay Aevum. Pay only after a Confirmation of Payee match.","image":"","services":',
            services,
            ',"x402Support":false,"active":',
            p.active ? "true" : "false"
        );
        string memory tail = string.concat(
            ',"registrations":[{"agentId":',
            _u(agentId),
            ',"agentRegistry":"',
            agentRegistry(),
            '"}],"supportedTrust":["reputation"],"payeesure":{"agentWallet":"',
            _addr(p.payout),
            '","paid":',
            _u(s.paid),
            ',"released":',
            _u(s.released),
            ',"recalled":',
            _u(s.recalled),
            ',"releasedVolume":',
            _u(s.releasedVolume),
            "}}"
        );
        return string.concat(head, tail);
    }

    // ------------------------------------------------------------ helpers

    function _u(uint256 v) internal pure returns (string memory) {
        if (v == 0) return "0";
        uint256 len;
        for (uint256 t = v; t != 0; t /= 10) ++len;
        bytes memory b = new bytes(len);
        while (v != 0) {
            b[--len] = bytes1(uint8(48 + v % 10));
            v /= 10;
        }
        return string(b);
    }

    function _addr(address a) internal pure returns (string memory) {
        bytes memory hexChars = "0123456789abcdef";
        bytes memory b = new bytes(42);
        b[0] = "0";
        b[1] = "x";
        uint160 v = uint160(a);
        for (uint256 i = 41; i > 1; --i) {
            b[i] = hexChars[v & 15];
            v >>= 4;
        }
        return string(b);
    }

    /// @dev JSON-escape quotes, backslashes and control characters (names are user input).
    function _esc(string memory s) internal pure returns (string memory) {
        bytes memory r = bytes(s);
        uint256 extra;
        for (uint256 i; i < r.length; ++i) {
            bytes1 c = r[i];
            if (c == '"' || c == "\\") extra += 1;
            else if (uint8(c) < 0x20) extra += 5;
        }
        if (extra == 0) return s;
        bytes memory out = new bytes(r.length + extra);
        bytes memory hexChars = "0123456789abcdef";
        uint256 j;
        for (uint256 i; i < r.length; ++i) {
            bytes1 c = r[i];
            if (c == '"' || c == "\\") {
                out[j++] = "\\";
                out[j++] = c;
            } else if (uint8(c) < 0x20) {
                out[j++] = "\\";
                out[j++] = "u";
                out[j++] = "0";
                out[j++] = "0";
                out[j++] = hexChars[uint8(c) >> 4];
                out[j++] = hexChars[uint8(c) & 15];
            } else {
                out[j++] = c;
            }
        }
        return string(out);
    }
}
