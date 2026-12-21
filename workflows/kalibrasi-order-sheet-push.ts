/**
 * [CORE] Order Intake to Monitoring Sheet (KalOrderSheetPush1)
 *
 * Webhook: POST /webhook/kalibrasi/orders/push-to-sheet
 * Body:    { "noOrder": "DAS26,0003" }
 *
 * Dual-Write Pipeline (Supabase SSOT -> Google Sheets Monitoring_Order_YYYY_MM):
 *   1. Fetches order header + ordered items + active monthly_drive_registry via rpc_get_order_for_sheet_push.
 *   2. Reads DATA ORDER!N11:AA350 to detect first empty row (or existing rows for idempotency).
 *   3. Writes ONLY the 4 input column ranges (M:Q, T:AD, AG:AH, AL:AQ) via values:batchUpdate
 *      with valueInputOption=USER_ENTERED — keeping all 11 live formula columns completely intact.
 *   4. Reads fresh Drive modifiedTime and calls rpc_mark_order_sheet_pushed to map real sheet_row_number
 *      values & update last_modified_time so KalReconciler001 stays 100% synchronized.
 *
 * Canonical importable artifact: workflows/json/kalibrasi-order-sheet-push.json
 */
export const WORKFLOW_ID = 'KalOrderSheetPush1';
export const WORKFLOW_NAME = '[CORE] Order Intake to Monitoring Sheet';
export const WEBHOOK_PATH = 'kalibrasi/orders/push-to-sheet';
export const PARENT_FOLDER_ID = 'KalFolderCore000';
