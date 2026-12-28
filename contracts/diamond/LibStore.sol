// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

library LibStore {
    // Every facet uses this same slot in the DIAMOND's storage.
    bytes32 internal constant SLOT = keccak256("sample-contract.store.storage.v1");

    struct Layout {
        uint256 value;
        // Append new fields here on upgrades; never reorder existing fields.
    }

    function layout() internal pure returns (Layout storage s) {
        bytes32 slot = SLOT;
        assembly { s.slot := slot }
    }
}
