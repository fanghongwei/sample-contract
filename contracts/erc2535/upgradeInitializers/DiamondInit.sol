// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";
import "../interfaces/IDiamondCut.sol";
import "../interfaces/IDiamondLoupe.sol";
import "../interfaces/IERC173.sol";
import "../libraries/LibDiamond.sol";
import "../libraries/LibCounter.sol";

/// @notice Runs via delegatecall during diamondCut to initialize ERC-165 interfaces and state.
contract DiamondInit {
    function init() external {
        _registerInterfaces();
    }

    function initWithCounter(uint256 initialCount, string calldata initialLabel) external {
        _registerInterfaces();
        LibCounter.Layout storage c = LibCounter.layout();
        c.count = initialCount;
        c.label = initialLabel;
    }

    function _registerInterfaces() internal {
        LibDiamond.DiamondStorage storage ds = LibDiamond.diamondStorage();
        ds.supportedInterfaces[type(IERC165).interfaceId] = true;
        ds.supportedInterfaces[type(IDiamondCut).interfaceId] = true;
        ds.supportedInterfaces[type(IDiamondLoupe).interfaceId] = true;
        ds.supportedInterfaces[type(IERC173).interfaceId] = true;
    }
}
