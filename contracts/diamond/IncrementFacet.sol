// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;
import "./LibStore.sol";

contract IncrementFacet {
    function increment() external {
        LibStore.layout().value += 1;
    }
}

// An upgrade with the same selector and storage layout, but different logic.
contract IncrementFacetV2 {
    function increment() external {
        LibStore.layout().value += 2;
    }
}
