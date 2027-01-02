// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "../libraries/LibCounter.sol";

contract CounterFacet {
    function getCount() external view returns (uint256) {
        return LibCounter.layout().count;
    }

    function getLabel() external view returns (string memory) {
        return LibCounter.layout().label;
    }

    function increment() external {
        LibCounter.layout().count += 1;
    }

    function setLabel(string calldata newLabel) external {
        LibCounter.layout().label = newLabel;
    }
}

/// @notice Upgrade facet that replaces increment() (+10) and adds reset().
contract CounterFacetV2 {
    function increment() external {
        LibCounter.layout().count += 10;
    }

    function reset() external {
        LibCounter.layout().count = 0;
    }
}
