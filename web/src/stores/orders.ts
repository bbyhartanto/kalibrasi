import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase, N8N_WEBHOOK_BASE } from '@/lib/supabase';
import { useAuthStore } from '@/stores/auth';
import {
  canSeePrices,
  type CalibrationOrder,
  type CalibrationOrderItem,
  type FinanceInvoice,
  type MonthlyDriveRegistry,
  type ShipmentRecord,
} from '@/types/kalibrasi';

export const useOrdersStore = defineStore('orders', () => {
  const registries = ref<MonthlyDriveRegistry[]>([]);
  const orders = ref<CalibrationOrder[]>([]);
  const itemsByOrder = ref<Record<string, CalibrationOrderItem[]>>({});
  const financeByOrder = ref<Record<string, FinanceInvoice>>({});
  const shipmentByOrder = ref<Record<string, ShipmentRecord>>({});

  const selectedMonth = ref<string>('ALL');
  const loading = ref(false);
  const syncing = ref(false);
  const error = ref<string | null>(null);
  const lastSyncMessage = ref<string | null>(null);
  const realtimeStatus = ref<'DISCONNECTED' | 'CONNECTING' | 'SUBSCRIBED'>('DISCONNECTED');

  let channel: RealtimeChannel | null = null;

  const filteredOrders = computed(() => {
    if (selectedMonth.value === 'ALL') return orders.value;
    return orders.value.filter((o) => o.source_month === selectedMonth.value);
  });

  async function fetchRegistries() {
    const { data, error: err } = await supabase
      .from('monthly_drive_registry')
      .select('*')
      .order('year_month', { ascending: false });

    if (err) throw err;
    registries.value = (data || []) as MonthlyDriveRegistry[];
  }

  async function fetchOrders() {
    const auth = useAuthStore();
    if (!auth.isAuthenticated) return;

    loading.value = true;
    error.value = null;

    try {
      await fetchRegistries();

      if (canSeePrices(auth.role)) {
        const [ordRes, finRes, shipRes] = await Promise.all([
          supabase.from('calibration_orders').select('*').order('no_order', { ascending: true }),
          supabase.from('finance_invoices').select('*').eq('invoice_seq', 1),
          supabase.from('shipments').select('*').eq('shipment_seq', 1),
        ]);

        if (ordRes.error) throw ordRes.error;
        orders.value = ((ordRes.data || []) as CalibrationOrder[]).sort((a, b) =>
          a.no_order.localeCompare(b.no_order, 'en', { numeric: true, sensitivity: 'base' })
        );

        const fMap: Record<string, FinanceInvoice> = {};
        if (!finRes.error && finRes.data) {
          for (const f of finRes.data as FinanceInvoice[]) {
            fMap[f.no_order] = f;
          }
        }
        financeByOrder.value = fMap;

        const sMap: Record<string, ShipmentRecord> = {};
        if (!shipRes.error && shipRes.data) {
          for (const s of shipRes.data as ShipmentRecord[]) {
            sMap[s.no_order] = s;
          }
        }
        shipmentByOrder.value = sMap;
      } else {
        // Price-masked operational RPC v2 (includes lifecycle_status & pooling progress without prices)
        const { data, error: rpcErr } = await supabase.rpc('rpc_get_orders_operational_v2', {
          p_source_month: null,
        });
        if (rpcErr) throw rpcErr;
        orders.value = ((data || []) as CalibrationOrder[]).sort((a, b) =>
          a.no_order.localeCompare(b.no_order, 'en', { numeric: true, sensitivity: 'base' })
        );
        financeByOrder.value = {};
        shipmentByOrder.value = {};
      }
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err);
    } finally {
      loading.value = false;
    }
  }

  async function fetchOrderItems(noOrder: string, force = false): Promise<CalibrationOrderItem[]> {
    if (!force && itemsByOrder.value[noOrder]) {
      return itemsByOrder.value[noOrder];
    }

    const auth = useAuthStore();
    if (canSeePrices(auth.role)) {
      const { data, error: err } = await supabase
        .from('calibration_order_items')
        .select('*')
        .eq('no_order', noOrder)
        .order('sheet_row_number', { ascending: true });

      if (err) throw err;
      const list = (data || []) as CalibrationOrderItem[];
      itemsByOrder.value = { ...itemsByOrder.value, [noOrder]: list };
      return list;
    } else {
      const { data, error: rpcErr } = await supabase.rpc('rpc_get_order_items_operational', {
        p_no_order: noOrder,
      });
      if (rpcErr) throw rpcErr;
      const list = (data || []) as CalibrationOrderItem[];
      itemsByOrder.value = { ...itemsByOrder.value, [noOrder]: list };
      return list;
    }
  }

  function subscribeRealtime() {
    if (channel) return;
    realtimeStatus.value = 'CONNECTING';
    channel = supabase
      .channel('kalibrasi-live-orders')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'calibration_orders' },
        () => {
          void fetchOrders();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'finance_invoices' },
        () => {
          void fetchOrders();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'calibration_order_items' },
        () => {
          void fetchOrders();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'monthly_drive_registry' },
        () => {
          void fetchRegistries();
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          realtimeStatus.value = 'SUBSCRIBED';
        } else if (status === 'CLOSED' || status === 'CHANNEL_ERROR') {
          realtimeStatus.value = 'DISCONNECTED';
        }
      });
  }

  function unsubscribeRealtime() {
    if (channel) {
      void supabase.removeChannel(channel);
      channel = null;
      realtimeStatus.value = 'DISCONNECTED';
    }
  }

  async function triggerReconcile(options: { force?: boolean; includeHistorical?: boolean; yearMonth?: string } = {}) {
    syncing.value = true;
    lastSyncMessage.value = null;
    try {
      const res = await fetch(`${N8N_WEBHOOK_BASE}/kalibrasi/reconcile/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          force: Boolean(options.force),
          includeHistorical: Boolean(options.includeHistorical),
          yearMonth: options.yearMonth || '',
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.message || `HTTP ${res.status}`);
      }
      lastSyncMessage.value = `Reconcile selesai: ${json.syncedCount} sheet di-sync, ${json.skippedCount} dilewati (tidak berubah).`;
      await fetchOrders();
      itemsByOrder.value = {};
      return json;
    } catch (err) {
      lastSyncMessage.value =
        'Gagal memicu n8n Reconciler: ' + (err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      syncing.value = false;
    }
  }

  async function issueOrderInvoice(noOrder: string) {
    const { data, error: rpcErr } = await supabase.rpc('rpc_issue_order_invoice', {
      p_no_order: noOrder,
      p_due_days: 30,
    });
    if (rpcErr) throw rpcErr;
    await fetchOrders();
    return data as {
      ok: boolean;
      invoice_no: string;
      lifecycle_status: string;
      audit_event_id: number;
    };
  }

  async function markInvoicePaid(noOrder: string, paymentMethod = 'TRANSFER') {
    const { data, error: rpcErr } = await supabase.rpc('rpc_mark_invoice_paid', {
      p_no_order: noOrder,
      p_payment_method: paymentMethod,
    });
    if (rpcErr) throw rpcErr;
    await fetchOrders();
    return data as {
      ok: boolean;
      payment_status: string;
      lifecycle_status: string;
      audit_event_id: number;
    };
  }

  function reset() {
    unsubscribeRealtime();
    registries.value = [];
    orders.value = [];
    itemsByOrder.value = {};
    financeByOrder.value = {};
    shipmentByOrder.value = {};
    error.value = null;
    lastSyncMessage.value = null;
  }

  return {
    registries,
    orders,
    filteredOrders,
    itemsByOrder,
    financeByOrder,
    shipmentByOrder,
    selectedMonth,
    loading,
    syncing,
    error,
    lastSyncMessage,
    realtimeStatus,
    fetchRegistries,
    fetchOrders,
    fetchOrderItems,
    subscribeRealtime,
    unsubscribeRealtime,
    triggerReconcile,
    issueOrderInvoice,
    markInvoicePaid,
    reset,
  };
});
