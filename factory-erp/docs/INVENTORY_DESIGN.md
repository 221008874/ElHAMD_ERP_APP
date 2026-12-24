# Inventory Module

## Purpose

Manage stock levels and movements across warehouses.

## Collections

### stock_levels

Fields:

* productId
* warehouseId
* availableQuantity
* reservedQuantity
* updatedAt

### stock_movements

Fields:

* productId
* warehouseId
* movementType
* quantity
* referenceType
* referenceId
* notes
* createdBy
* createdAt

### stock_transfers

Fields:

* sourceWarehouseId
* destinationWarehouseId
* status
* notes
* createdBy
* createdAt

## Movement Types

* IN
* OUT
* ADJUSTMENT
* TRANSFER_IN
* TRANSFER_OUT

## Transfer Status

* DRAFT
* APPROVED
* COMPLETED
* CANCELLED

## Operations

### Receive Stock

Increase inventory.

### Issue Stock

Decrease inventory.

### Transfer Stock

Move inventory between warehouses.

### Adjust Stock

Correct inventory quantities.

## Reports

### Current Stock

Inventory by warehouse.

### Movement History

Chronological movement tracking.

### Low Stock

Products below minimum quantity.

### Transfer Report

Warehouse transfer history.
