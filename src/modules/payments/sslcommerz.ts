import { createRequire } from "node:module";

/**
 * Typed facade over the untyped `sslcommerz-lts` CommonJS SDK.
 *
 * The package ships no type declarations. Loading it through `createRequire`
 * and narrowing the exported constructor here - in a regular module that is
 * imported by the payment service - keeps the types independent of ambient
 * `.d.ts` discovery, so the production build cannot silently lose them.
 */

/** SSLCommerz v4 session initialization payload. */
export interface SSLCommerzInitData {
  total_amount: string | number;
  currency: string;
  tran_id: string;
  success_url: string;
  fail_url: string;
  cancel_url: string;
  ipn_url: string;
  shipping_method: string;
  product_name: string;
  product_category: string;
  product_profile: string;
  cus_name: string;
  cus_email: string;
  cus_add1: string;
  cus_add2: string;
  cus_city: string;
  cus_state: string;
  cus_postcode: string;
  cus_country: string;
  cus_phone: string;
  cus_fax: string;
  ship_name: string;
  ship_add1: string;
  ship_add2: string;
  ship_city: string;
  ship_state: string;
  ship_postcode: string;
  ship_country: string;
  [key: string]: unknown;
}

/** Response of the SSLCommerz session initialization API. */
export interface SSLCommerzInitResponse {
  status?: string;
  sessionkey?: string;
  GatewayPageURL?: string;
  failedreason?: string;
  [key: string]: unknown;
}

/**
 * Response of the SSLCommerz Order Validation API. Its fields are not
 * guaranteed, so callers narrow this defensively.
 */
export type SSLCommerzValidationResponse = Record<string, unknown>;

interface SSLCommerzPaymentInstance {
  init(data: SSLCommerzInitData): Promise<SSLCommerzInitResponse>;
  validate(data: { val_id: string }): Promise<SSLCommerzValidationResponse>;
}

interface SSLCommerzPaymentConstructor {
  new (
    storeId: string,
    storePassword: string,
    live?: boolean,
  ): SSLCommerzPaymentInstance;
}

const nodeRequire = createRequire(import.meta.url);
const sslCommerzModule: unknown = nodeRequire("sslcommerz-lts");

export const SSLCommerzPayment =
  sslCommerzModule as SSLCommerzPaymentConstructor;
