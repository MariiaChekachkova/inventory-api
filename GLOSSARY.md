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
An Employee with the Admin Role. In the API, only an Admin can create other Employees (Admins or Workers) and create or change Products. An Operator can also create an Admin, but only from the command line, outside the API.
_Avoid_: Administrator, manager, superuser

**Worker**:
An Employee with the Worker Role. A Worker records Stock Movements and sees Stock Levels, but cannot create or change Products.
_Avoid_: Staff member

**Session**:
The period in which one Employee is signed in on one device, from login until logout or expiry. An Employee may have several Sessions at once.
_Avoid_: Login (as a noun), token

**Operator**:
The person who runs the server and creates Admins from the command line, outside the API. The command line creates only Admins; Workers are created by an Admin through the API. Operator is not a Role, and an Operator needs no Employee account.
_Avoid_: Sysadmin, root user

## Products and stock

**Product**:
A kind of goods the warehouse keeps, identified by its SKU and counted in one Unit. A Product is never deleted.
_Avoid_: Item, article, goods (for one Product)

**SKU**:
The code that identifies one Product. No two Products have the same SKU, in any letter case.
_Avoid_: Article number, code, artikul

**Unit**:
The unit in which a Product is counted, from a fixed list: pcs, kg, g, l, ml, m, pack. Quantities in pcs and pack are whole numbers; quantities in the other Units may have up to three decimal places.
_Avoid_: Measure, UoM

**Stock Movement**:
A recorded change of one Product's quantity in the warehouse: a Receipt or a Write-off. It has a quantity greater than zero and at most 1,000,000, the time it was recorded and the Employee who recorded it, and it is never changed or deleted.
_Avoid_: Transaction, operation, entry

**Receipt**:
A Stock Movement that brings a quantity of a Product into the warehouse.
_Avoid_: Arrival, delivery, incoming

**Write-off**:
A Stock Movement that takes a quantity of a Product out of the warehouse. A Write-off can never take more than the current Stock Level.
_Avoid_: Withdrawal, outgoing, consumption

**Stock Level**:
The quantity of a Product in the warehouse now: all its Receipts minus all its Write-offs. It is zero for a new Product, changes only through Stock Movements, and is never negative or above 1,000,000,000.
_Avoid_: Inventory, balance, remainder, stock (alone)
