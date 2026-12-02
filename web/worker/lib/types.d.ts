export interface Env {
  ASSETS: Fetcher;
  SVENN_TIMESHEET_WRITE: DurableObjectNamespace<import('../apps/svenn/timesheet-write.js').SvennTimesheetWrite>;
  ONGOING_WMS_SYNC: DurableObjectNamespace<import('../apps/ongoing-wms/sync-do.js').OngoingWmsSync>;
  REAI_ORIGIN?: string;
  SESSION_SECRET?: string;
}

export interface ReAITenant {
  id: number;
  companyName: string;
  currencyCode: string;
}

export interface SessionData {
  accessToken: string;
  tenantId: number;
  tenants: ReAITenant[];
  issuedAt: number;
}

export interface CompanySettings {
  company: {
    name: string;
    organizationNumber: string | null;
  };
  vatRegistered: boolean;
}

export interface LedgerAccount {
  accountNumber: string;
  number: string;
  restrictedToSystemUsage: boolean;
  subsidiaryLedger: {
    type: string;
    id: number;
  } | null;
}

export interface CompanyBank {
  id: number;
  ledgerAccountNumber: string;
  currencyCode: string;
  archived: boolean;
}

export interface VoucherSummary {
  id: number;
  number: string;
  description: string | null;
}
