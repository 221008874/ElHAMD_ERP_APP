import { useStockSummary, useLowStock, useNegativeStock } from '../hooks/useInventory';
import { InventorySummaryCards } from '../components/InventorySummaryCards';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { Link } from 'react-router-dom';
import { cn } from '../../../lib/utils';

export default function InventoryDashboardPage() {
  const { data: summary, isLoading: summaryLoading } = useStockSummary();
  const { data: lowStock } = useLowStock();
  const { data: negativeStock } = useNegativeStock();

  return (
    <EntityPageLayout
      title="Inventory Dashboard"
      description="Overview of stock levels, movements, and transfers"
    >
      <div className="space-y-6">
        <InventorySummaryCards summary={summary} isLoading={summaryLoading} />

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
            <h3 className="mb-3 text-sm font-medium">Low Stock Products</h3>
            {!lowStock || lowStock.length === 0 ? (
              <p className="text-sm text-muted-foreground">No low stock items</p>
            ) : (
              <div className="space-y-2">
                {lowStock.slice(0, 5).map((item) => (
                  <div key={item.id} className="flex items-center justify-between text-sm">
                    <span className="truncate font-medium">{item.productName || item.productId}</span>
                    <span className={cn(
                      'tabular-nums font-medium',
                      item.quantity <= 0 ? 'text-red-600' : 'text-amber-600',
                    )}>
                      {item.quantity} / {item.minimumStockLevel}
                    </span>
                  </div>
                ))}
                {lowStock.length > 5 && (
                  <Link to="/inventory/stock-levels?lowStock=true" className="block text-xs text-primary hover:underline">
                    View all {lowStock.length} low stock items
                  </Link>
                )}
              </div>
            )}
          </div>

          <div className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
            <h3 className="mb-3 text-sm font-medium">Negative Stock</h3>
            {!negativeStock || negativeStock.length === 0 ? (
              <p className="text-sm text-muted-foreground">No negative stock items</p>
            ) : (
              <div className="space-y-2">
                {negativeStock.slice(0, 5).map((item) => (
                  <div key={item.id} className="flex items-center justify-between text-sm">
                    <span className="truncate font-medium">{item.productName || item.productId}</span>
                    <span className="tabular-nums font-medium text-red-600">{item.quantity}</span>
                  </div>
                ))}
                {negativeStock.length > 5 && (
                  <Link to="/inventory/stock-levels" className="block text-xs text-primary hover:underline">
                    View all {negativeStock.length} negative stock items
                  </Link>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="flex gap-4">
          <Link
            to="/inventory/stock-levels"
            className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            View Stock Levels
          </Link>
          <Link
            to="/inventory/movements"
            className="inline-flex h-9 items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium hover:bg-accent hover:text-accent-foreground"
          >
            View Movements
          </Link>
          <Link
            to="/inventory/transfers"
            className="inline-flex h-9 items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium hover:bg-accent hover:text-accent-foreground"
          >
            View Transfers
          </Link>
        </div>
      </div>
    </EntityPageLayout>
  );
}
