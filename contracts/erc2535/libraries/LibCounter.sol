// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

library LibCounter {
    bytes32 internal constant SLOT = keccak256("sample-contract.erc2535.counter.storage.v1");

    struct Layout {
        uint256 count;
        string label;
        // Append new fields here on upgrades; never reorder existing fields.
    }

    function layout() internal pure returns (Layout storage s) {
        bytes32 slot = SLOT;
        assembly {
            s.slot := slot
        }
    }
}
