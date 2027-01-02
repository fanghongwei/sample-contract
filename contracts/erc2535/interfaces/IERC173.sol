// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title ERC-173 Contract Ownership Standard
interface IERC173 {
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    /// @notice Get the address of the owner.
    function owner() external view returns (address owner_);

    /// @notice Set the address of the new owner of the contract.
    function transferOwnership(address _newOwner) external;
}
