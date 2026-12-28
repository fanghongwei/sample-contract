// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @notice Teaching example: selector routing and shared diamond storage.
/// Not a full ERC-2535 implementation (no standard diamondCut or loupe).
contract StoreDiamond {
    address public immutable owner;
    mapping(bytes4 => address) private routes;

    event FacetSet(bytes4 indexed selector, address indexed facet);

    constructor() { owner = msg.sender; }

    // Add or replace a route; address(0) removes it. Only the owner can upgrade.
    function setFacet(address facet, bytes4[] calldata selectors) external {
        require(msg.sender == owner, "Only owner");
        require(facet == address(0) || (facet != address(this) && facet.code.length > 0), "Invalid facet");
        for (uint256 i; i < selectors.length; ++i) {
            bytes4 selector = selectors[i];
            require(
                selector != this.owner.selector &&
                selector != this.setFacet.selector &&
                selector != this.facetAddress.selector,
                "Reserved selector"
            );
            routes[selector] = facet;
            emit FacetSet(selector, facet);
        }
    }

    function facetAddress(bytes4 selector) external view returns (address) {
        return routes[selector];
    }

    fallback() external {
        address facet = routes[msg.sig];
        require(facet != address(0), "Unknown selector");
        // Execute facet code using this diamond's storage, preserving msg.sender.
        assembly {
            calldatacopy(0, 0, calldatasize())
            let success := delegatecall(gas(), facet, 0, calldatasize(), 0, 0)
            returndatacopy(0, 0, returndatasize())
            switch success
            case 0 { revert(0, returndatasize()) }
            default { return(0, returndatasize()) }
        }
    }
}
