import { z } from 'zod';

const salarySchema = z.object({
  basic: z.number({ message: 'الراتب الأساسي مطلوب' }).min(0, 'الراتب الأساسي لا يمكن أن يكون سالباً'),
  housingAllowance: z.number({ message: 'أدخل بدل السكن كرقم صحيح' }).min(0, 'بدل السكن لا يمكن أن يكون سالباً').optional(),
  transportAllowance: z.number({ message: 'أدخل بدل النقل كرقم صحيح' }).min(0, 'بدل النقل لا يمكن أن يكون سالباً').optional(),
  otherAllowances: z.number({ message: 'أدخل بدلات أخرى كرقم صحيح' }).min(0, 'البدلات لا يمكن أن تكون سالبة').optional(),
});

export const employeeFormSchema = z
  .object({
    code: z.string().min(1, 'كود الموظف مطلوب'),
    // Required: this application gives every employee a login account, so an
    // employee record with no account would be a payroll subject that can never
    // be reconciled to an authenticated identity.
    userId: z.string().min(1, 'حساب الدخول مطلوب لكل موظف'),
    fullName: z.string().min(1, 'اسم الموظف مطلوب'),
    email: z.string().email('بريد إلكتروني غير صالح').optional().or(z.literal('')),
    phone: z.string().optional(),
    nationalId: z.string().optional(),
    nationality: z.string().optional(),
    jobTitle: z.string().optional(),
    department: z.string().optional(),
    employmentType: z.enum(['full_time', 'part_time', 'contract', 'temporary'], {
      message: 'نوع التعاقد مطلوب',
    }),
    hireDate: z.date({ message: 'تاريخ التعيين مطلوب' }),
    endDate: z.date().optional(),
    status: z.enum(['active', 'on_leave', 'inactive', 'terminated'], { message: 'حالة الموظف مطلوبة' }),
    salary: salarySchema,
    costCenterId: z.string().optional(),
    /**
     * Required, unlike every other optional field on this form: it is the
     * accounting destination of this employee's gross pay. A factory charges
     * direct labour to manufacturing and administration to operations, so the
     * destination is a property of the individual — an employee saved without
     * one would block the next payroll approval instead of merely being
     * incomplete. `EmployeesService` re-validates it as a postable leaf expense
     * account, so this only catches "nothing picked".
     */
    payrollExpenseAccountId: z.string().min(1, 'حساب مصروف راتب الموظف مطلوب'),
    bankName: z.string().optional(),
    iban: z.string().optional(),
    notes: z.string().optional(),
  })
  .refine((data) => !data.endDate || data.endDate >= data.hireDate, {
    message: 'تاريخ انتهاء الخدمة لا يمكن أن يسبق تاريخ التعيين',
    path: ['endDate'],
  })
  .refine((data) => data.status !== 'terminated' || !!data.endDate, {
    message: 'تاريخ انتهاء الخدمة مطلوب عند إنهاء علاقة العمل',
    path: ['endDate'],
  });

export type EmployeeFormData = z.infer<typeof employeeFormSchema>;