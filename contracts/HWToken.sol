// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Fixed-supply HW token. All tokens are issued to the deployer.
contract HWToken is ERC20 {
    constructor() ERC20("HW", "HW") {
        _mint(msg.sender, 1_000_000 * 10 ** decimals());
    }
}
