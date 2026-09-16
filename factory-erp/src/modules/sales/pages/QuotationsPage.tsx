import { useCallback, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { addDays } from 'date-fns';
import { useSalesQuotations, useSalesCustomers, useCreateQuotation, useConvertToOrder } from '../hooks/useSales';
import { useProductList } from '../../../hooks/useProducts';
import { useReferenceData, useWarehousesMap } from '../../../hooks/useReferenceData';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useAuthStore } from '../../../stores/authStore';
import { useCostCenterList } from '../../../hooks/useCostCenters';
import { customerOption, productOption, costCenterOption, warehouseOption } from '../../../lib/selectLabels';
import { useFormatCurrency, useCurrencySymbol } from '../../../hooks/useCurrencySymbol';
import type { Quotation } from '../../../types/firebase/quotations';

const emptyForm = () => ({
  customerId: '',
  productId: '',
  quantity: '1',
  unitPrice: '0',
  validUntil: addDays(new Date(), 30).toISOString().slice(0, 10),
  notes: '',
});

export default function QuotationsPage() {
  const { hasPermission } = useAuthStore();
  const { toast } = useToast();
  const navigate = useNavigate();
  const { data: quotations, isLoading } = useSalesQuotations();
  const { data: customers } = useSalesCustomers();
  const { data: productsData } = useProductList({ pageSize: 500 });
  const { customerName } = useReferenceData();
  const warehousesMap = useWarehousesMap();
  const [convertWarehouseId, setConvertWarehouseId] = useState('');
  const [convertCostCenterId, setConvertCostCenterId] = useState('');
  const { data: costCenterList } = useCostCenterList({ pageSize: 200 });
  const costCenterOptions = (costCenterList?.data ?? []).filter((c) => c.isActive).map((c) => costCenterOption(c));
  const createQuotation = useCreateQuotation();
  const convertToOrder = useConvertToOrder();

  const canWrite = hasPermission('sales:write');
  const fmtCurrency = useFormatCurrency();
  const currencySymbol = useCurrencySymbol();

  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [convertTarget, setConvertTarget] = useState<Quotation | null>(null);
  const [convertError, setConvertError] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const handleSearch = useCallback((value: string) => setSearch(value), []);

  const filteredQuotations = useMemo(() => {
    const list = quotations ?? [];
    const term = search.trim().toLowerCase();
    if (!term) return list;
    return list.filter((q) =>
      [q.quoteNumber, q.customerId, q.status]
        .join(' ')
        .toLowerCase()
        .includes(term),
    );
  }, [quotations, search]);

  const productOptions = useMemo(
    () =>
      (productsData?.data ?? [])
        .filter((p) => p.isActive)
        .map((p) => productOption(p)),
    [productsData],
  );

  const selectedProduct = useMemo(
    () => (productsData?.data ?? []).find((p) => p.id === form.productId),
    [productsData, form.productId],
  );

  const subtotal = (Number(form.quantity) || 0) * (Number(form.unitPrice) || 0);

  const handleProductChange = (productId: string) => {
    const product = (productsData?.data ?? []).find((p) => p.id === productId);
    setForm((prev) => ({
      ...prev,
      productId,
      unitPrice: product ? String(product.unitPrice) : '0',
    }));
  };

  const handleCreate = async () => {
    if (!form.customerId || !form.productId) {
      setFormError('اختر العميل والمنتج');
      return;
    }
    if ((Number(form.quantity) || 0) <= 0) {
      setFormError('الكمية يجب أن تكون أكبر من صفر');
      return;
    }
    if (!selectedProduct) {
      setFormError('تعذر العثور على المنتج المحدد');
      return;
    }
    setFormError(null);
    try {
      await createQuotation.mutateAsync({
        customerId: form.customerId,
        validUntil: new Date(form.validUntil),
        items: [
          {
            productId: selectedProduct.id,
            productCode: selectedProduct.code,
            productName: selectedProduct.name,
            quantity: Number(form.quantity),
            unit: selectedProduct.unit,
            unitPrice: Number(form.unitPrice),
            totalPrice: subtotal,
          },
        ],
        subtotal,
        tax: 0,
        total: subtotal,
        notes: form.notes || undefined,
      });
      toast({ type: 'success', title: 'تم إنشاء عرض السعر', description: 'تم الحفظ بنجاح.' });
      setCreateOpen(false);
      setForm(emptyForm());
    } catch {
      setFormError('فشل في إنشاء عرض السعر');
    }
  };

  const handleConvert = async () => {
    if (!convertTarget) return;
    setConvertError(null);
    try {
      const so = await convertToOrder.mutateAsync({
        quotationId: convertTarget.id,
        data: {
          customerId: convertTarget.customerId,
          quotationId: convertTarget.id,
          items: convertTarget.items,
          subtotal: convertTarget.subtotal,
          tax: convertTarget.tax,
          total: convertTarget.total,
          notes: convertTarget.notes,
          warehouseId: convertWarehouseId || undefined,
          costCenterId: convertCostCenterId || undefined,
        },
      });
      toast({ type: 'success', title: 'تم تحويل العرض لأمر', description: `رقم الأمر: ${so.soNumber}` });
      setConvertTarget(null);
      setConvertWarehouseId('');
      setConvertCostCenterId('');
      navigate('/sales/orders');
    } catch {
      setConvertError('فشل في تحويل العرض إلى أمر');
    }
  };

  return (
    <EntityPageLayout
      title="عروض الأسعار"
      description="إنشاء ومتابعة عروض الأسعار"
      actions={
        canWrite && (
          <button
            onClick={() => {
              setForm(emptyForm());
              setFormError(null);
              setCreateOpen(true);
            }}
            className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            + عرض سعر جديد
          </button>
        )
      }
    >
      <TableToolbar
        searchValue={search}
        onSearchChange={handleSearch}
        searchPlaceholder="بحث في عروض الأسعار..."
      />
      {isLoading ? (
        <LoadingState />
      ) : filteredQuotations.length > 0 ? (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-4 py-2 text-start font-medium text-muted-foreground">رقم العرض</th>
                <th className="px-4 py-2 text-start font-medium text-muted-foreground">العميل</th>
                <th className="px-4 py-2 text-start font-medium text-muted-foreground">الإجمالي</th>
                <th className="px-4 py-2 text-start font-medium text-muted-foreground">الحالة</th>
                <th className="px-4 py-2 text-start font-medium text-muted-foreground">صالح حتى</th>
                <th className="px-4 py-2 text-start font-medium text-muted-foreground">إجراءات</th>
              </tr>
            </thead>
            <tbody>
              {filteredQuotations.map((q) => (
                <tr key={q.id} className="border-b hover:bg-muted/30">
                  <td className="px-4 py-2 font-medium">{q.quoteNumber}</td>
                  <td className="px-4 py-2">{customerName(q.customerId)}</td>
                   <td className="px-4 py-2">{fmtCurrency(q.total)}</td>
                  <td className="px-4 py-2"><StatusBadge status={q.status} /></td>
                  <td className="px-4 py-2 text-muted-foreground">
                    {q.validUntil?.toDate().toLocaleDateString('ar-EG') ?? '-'}
                  </td>
                  <td className="px-4 py-2">
                    {q.status === 'draft' && canWrite ? (
                      <button
                        onClick={() => {
                          setConvertTarget(q);
                          setConvertError(null);
                          setConvertWarehouseId('');
                          setConvertCostCenterId('');
                        }}
                        className="text-xs text-blue-600 hover:underline"
                      >
                        تحويل لأمر
                      </button>
                    ) : (
                      <span className="text-xs text-muted-foreground">-</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{search ? 'لا توجد نتائج مطابقة للبحث.' : 'لا توجد عروض أسعار بعد.'}</p>
      )}

      <FormDialog
        open={createOpen}
        onOpenChange={(open) => {
          setCreateOpen(open);
          if (!open) {
            setForm(emptyForm());
            setFormError(null);
          }
        }}
        title="عرض سعر جديد"
        description="اختر العميل والمنتج ثم أدخل الكمية والسعر"
        onSave={handleCreate}
        saveLabel="إنشاء العرض"
        isLoading={createQuotation.isPending}
        error={formError}
      >
        <SelectField
          label="العميل"
          options={(customers ?? []).filter((c) => c.isActive).map((c) => customerOption({ id: c.id, code: c.code, name: c.name }))}
          value={form.customerId}
          onChange={(e) => setForm({ ...form, customerId: e.target.value })}
          placeholder="اختر العميل"
        />
        <SelectField
          label="المنتج"
          options={productOptions}
          value={form.productId}
          onChange={(e) => handleProductChange(e.target.value)}
          placeholder="اختر المنتج"
        />
        <div className="grid grid-cols-2 gap-4">
          <TextField
            label="الكمية"
            type="number"
            min="1"
            value={form.quantity}
            onChange={(e) => setForm({ ...form, quantity: e.target.value })}
          />
          <TextField
            label={`سعر الوحدة (${currencySymbol})`}
            type="number"
            min="0"
            step="0.01"
            value={form.unitPrice}
            onChange={(e) => setForm({ ...form, unitPrice: e.target.value })}
          />
        </div>
        <div className="rounded-md border bg-muted/30 px-3 py-2 text-sm">
          <span className="text-muted-foreground">الإجمالي: </span>
          <span className="font-semibold">{fmtCurrency(subtotal)}</span>
        </div>
        <TextField
          label="صالح حتى"
          type="date"
          value={form.validUntil}
          onChange={(e) => setForm({ ...form, validUntil: e.target.value })}
        />
        <TextField
          label="ملاحظات"
          value={form.notes}
          onChange={(e) => setForm({ ...form, notes: e.target.value })}
          placeholder="ملاحظات (اختياري)"
        />
      </FormDialog>

      <ConfirmDialog
        open={!!convertTarget}
        onOpenChange={(open) => {
          if (!open) {
            setConvertTarget(null);
            setConvertWarehouseId('');
            setConvertCostCenterId('');
          }
        }}
        title="تحويل العرض إلى أمر بيع"
        description={`سيتم إنشاء أمر بيع بحالة قيد الانتظار من العرض ${convertTarget?.quoteNumber ?? ''}. هل تريد المتابعة؟`}
        confirmLabel="تحويل"
        onConfirm={handleConvert}
        isLoading={convertToOrder.isPending}
      >
        <SelectField
          label="المستودع"
          value={convertWarehouseId}
          onChange={(e) => setConvertWarehouseId(e.target.value)}
          options={Array.from(warehousesMap, ([id, w]) => warehouseOption({ id, code: w.code, name: w.name }))}
          placeholder="اختر المستودع"
        />
        <SelectField
          label="Cost Center"
          value={convertCostCenterId}
          onChange={(e) => setConvertCostCenterId(e.target.value)}
          options={costCenterOptions}
          placeholder="اختر مركز التكلفة (اختياري)"
        />
        {convertError && (
          <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{convertError}</p>
        )}
      </ConfirmDialog>
    </EntityPageLayout>
  );
}
