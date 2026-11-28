import type { Customer, InventoryMovement, Motorcycle, Product, PurchaseOrExpense, RepairOrder, Sale, WorkshopSettings } from '../types/workshop';

export const BRAND_ASSETS = { logo: '/images/zona_racing_logo_1795298880163.jpg' };

// Los módulos operativos todavía no tienen persistencia; no se precargan datos ficticios.
export const INITIAL_PRODUCTS: Product[] = [];
export const INITIAL_CUSTOMERS: Customer[] = [];
export const INITIAL_MOTORCYCLES: Motorcycle[] = [];
export const INITIAL_REPAIRS: RepairOrder[] = [];
export const INITIAL_SALES: Sale[] = [];
export const INITIAL_MOVEMENTS: InventoryMovement[] = [];
export const INITIAL_TRANSACTIONS: PurchaseOrExpense[] = [];
export const MONTHLY_CHART_SERIES: { month: string; ingresos: number; gastos: number; resultado: number }[] = [];

export const INITIAL_SETTINGS: WorkshopSettings = {
  workshopName: 'Zona Racing', legalName: '', taxId: '', phone: '', email: '', address: '', city: '',
  currencySymbol: 'S/', workHours: '', lowStockAlertDefault: 5, theme: 'light', compactTables: false,
  showDemoBanner: true, paymentMethods: [
    { id: 'efectivo', label: 'Efectivo', enabled: true, accountInfo: '' },
    { id: 'yape_plin', label: 'Yape / Plin', enabled: true, accountInfo: '' },
    { id: 'transferencia', label: 'Transferencia', enabled: true, accountInfo: '' },
  ], team: [],
};
