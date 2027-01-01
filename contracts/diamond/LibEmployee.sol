// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

library LibEmployee {
    // Dedicated diamond storage slot — isolated from LibStore.SLOT.
    bytes32 internal constant SLOT = keccak256("sample-contract.employee.storage.v1");

    struct Employee {
        uint256 id;
        string name;
        string role;
        string department;
        bool active;
    }

    struct Layout {
        mapping(uint256 => Employee) employees;
        mapping(uint256 => bool) exists;
        uint256 count;
        // Append new fields here on upgrades; never reorder existing fields.
    }

    function layout() internal pure returns (Layout storage s) {
        bytes32 slot = SLOT;
        assembly { s.slot := slot }
    }
}
