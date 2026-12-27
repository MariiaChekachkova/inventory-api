# Inventory

The inventory of a small shop's warehouse, and the people who manage it through the API.

## People and access

**Employee**:
A person who works in the warehouse and has an account in the API. Every Employee has exactly one Role.
_Avoid_: User, staff, account, worker (as a general word for any Employee)

**Role**:
The kind of access an Employee has. There are two Roles: Admin and Worker.
_Avoid_: Permission level, group

**Admin**:
An Employee with the Admin Role. Only an Admin can create other Employees.
_Avoid_: Administrator, manager, superuser

**Worker**:
An Employee with the Worker Role. What a Worker may do with the warehouse is decided with the warehouse feature.
_Avoid_: Staff member, operator
