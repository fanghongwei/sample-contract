// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "./LibEmployee.sol";

contract EmployeeFacet {
    event EmployeeSet(
        uint256 indexed id,
        string name,
        string role,
        string department,
        bool active
    );
    event EmployeeRemoved(uint256 indexed id);

    // Intentionally permissionless for this example.
    function setEmployee(
        uint256 id,
        string calldata name,
        string calldata role,
        string calldata department,
        bool active
    ) external {
        require(id != 0, "Invalid id");
        require(bytes(name).length > 0, "Empty name");

        LibEmployee.Layout storage s = LibEmployee.layout();
        if (!s.exists[id]) {
            s.exists[id] = true;
            s.count += 1;
        }
        s.employees[id] = LibEmployee.Employee({
            id: id,
            name: name,
            role: role,
            department: department,
            active: active
        });

        emit EmployeeSet(id, name, role, department, active);
    }

    function getEmployee(uint256 id) external view returns (LibEmployee.Employee memory) {
        LibEmployee.Layout storage s = LibEmployee.layout();
        require(s.exists[id], "Employee not found");
        return s.employees[id];
    }

    function removeEmployee(uint256 id) external {
        LibEmployee.Layout storage s = LibEmployee.layout();
        require(s.exists[id], "Employee not found");
        delete s.employees[id];
        delete s.exists[id];
        s.count -= 1;
        emit EmployeeRemoved(id);
    }

    function employeeCount() external view returns (uint256) {
        return LibEmployee.layout().count;
    }
}
