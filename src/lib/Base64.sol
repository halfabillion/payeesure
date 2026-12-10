// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Minimal RFC 4648 base64 encoder for on-chain data: URIs.
library Base64 {
    bytes internal constant TABLE = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

    function encode(bytes memory data) internal pure returns (string memory) {
        uint256 len = data.length;
        if (len == 0) return "";
        bytes memory out = new bytes(4 * ((len + 2) / 3));
        uint256 j;
        for (uint256 i; i < len; i += 3) {
            uint256 a = uint8(data[i]);
            uint256 b = i + 1 < len ? uint8(data[i + 1]) : 0;
            uint256 c = i + 2 < len ? uint8(data[i + 2]) : 0;
            uint256 triple = (a << 16) | (b << 8) | c;
            out[j++] = TABLE[(triple >> 18) & 63];
            out[j++] = TABLE[(triple >> 12) & 63];
            out[j++] = i + 1 < len ? TABLE[(triple >> 6) & 63] : bytes1("=");
            out[j++] = i + 2 < len ? TABLE[triple & 63] : bytes1("=");
        }
        return string(out);
    }
}
