// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;
import "./LibStore.sol";

contract StoreFacet {
    event ValueStored(address indexed caller, uint256 value);

    // Intentionally permissionless for this example.
    function store(uint256 value) external {
        LibStore.layout().value = value;
        emit ValueStored(msg.sender, value);
    }

    function retrieve() external view returns (uint256) {
        return LibStore.layout().value;
    }
}
