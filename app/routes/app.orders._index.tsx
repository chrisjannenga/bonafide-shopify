import type { LoaderFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import {
  useFetcher,
  useLoaderData,
  useNavigate,
  useRouteError,
  useSearchParams,
} from "@remix-run/react";
import {
  Badge,
  Banner,
  BlockStack,
  Button,
  Card,
  IndexTable,
  InlineStack,
  Layout,
  Modal,
  Page,
  Pagination,
  Select,
  Tabs,
  Text,
  TextField,
  useIndexResourceState,
} from "@shopify/polaris";
import { useCallback, useState } from "react";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import type { OrderStatus } from "@prisma/client";

const PAGE_SIZE = 25;

const STATUS_BADGE: Record<
  OrderStatus,
  { tone: "info" | "success" | "warning" | "critical" | undefined; label: string }
> = {
  DRAFT:         { tone: "info",     label: "Draft" },
  CONFIRMED:     { tone: "warning",  label: "Confirmed" },
  INVOICE_SENT:  { tone: "info",     label: "Invoice Sent" },
  PAID:          { tone: "success",  label: "Paid" },
  CANCELLED:     { tone: "critical", label: "Cancelled" },
};

const ALL_STATUSES: OrderStatus[] = ["DRAFT", "CONFIRMED", "INVOICE_SENT", "PAID", "CANCELLED"];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);

  const sp = new URL(request.url).searchParams;
  const statusParam = sp.get("status") as OrderStatus | null;
  const dateFrom = sp.get("dateFrom") || null;
  const dateTo = sp.get("dateTo") || null;
  const customerQ = sp.get("customer") || null;
  const page = Math.max(1, parseInt(sp.get("page") ?? "1", 10));

  const where: any = {};
  if (statusParam && ALL_STATUSES.includes(statusParam)) {
    where.status = statusParam;
  }
  if (dateFrom) {
    where.createdAt = { ...(where.createdAt ?? {}), gte: new Date(dateFrom) };
  }
  if (dateTo) {
    const toDate = new Date(dateTo);
    toDate.setHours(23, 59, 59, 999);
    where.createdAt = { ...(where.createdAt ?? {}), lte: toDate };
  }
  if (customerQ) {
    where.customer = { name: { contains: customerQ } };
  }

  const [orders, total, gmailAccounts] = await Promise.all([
    prisma.weightOrder.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: PAGE_SIZE,
      skip: (page - 1) * PAGE_SIZE,
      include: { customer: true, lineItems: true },
    }),
    prisma.weightOrder.count({ where }),
    prisma.staffGmailAccount.findMany({ orderBy: { email: "asc" } }),
  ]);

  return json({
    orders,
    total,
    page,
    pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)),
    gmailAccounts: gmailAccounts.map((a) => ({ id: a.id, email: a.email, displayName: a.displayName })),
  });
};

export default function OrdersIndex() {
  const { orders, total, page, pageCount, gmailAccounts } = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  // ── Filter state ────────────────────────────────────────────────────────────
  const currentStatus = (searchParams.get("status") as OrderStatus | null) ?? null;
  const [dateFrom, setDateFrom] = useState(searchParams.get("dateFrom") ?? "");
  const [dateTo, setDateTo] = useState(searchParams.get("dateTo") ?? "");
  const [customerFilter, setCustomerFilter] = useState(searchParams.get("customer") ?? "");

  const applyFilters = useCallback(() => {
    const next = new URLSearchParams();
    if (currentStatus) next.set("status", currentStatus);
    if (dateFrom) next.set("dateFrom", dateFrom);
    if (dateTo) next.set("dateTo", dateTo);
    if (customerFilter) next.set("customer", customerFilter);
    setSearchParams(next);
  }, [currentStatus, dateFrom, dateTo, customerFilter, setSearchParams]);

  const clearFilters = useCallback(() => {
    setDateFrom("");
    setDateTo("");
    setCustomerFilter("");
    const next = new URLSearchParams();
    if (currentStatus) next.set("status", currentStatus);
    setSearchParams(next);
  }, [currentStatus, setSearchParams]);

  // ── Status tabs ─────────────────────────────────────────────────────────────
  const tabStatuses: (OrderStatus | null)[] = [null, ...ALL_STATUSES];
  const tabLabels = ["All", "Draft", "Confirmed", "Invoice Sent", "Paid", "Cancelled"];
  const selectedTabIndex = tabStatuses.indexOf(currentStatus);

  const handleTabChange = useCallback(
    (index: number) => {
      const next = new URLSearchParams(searchParams);
      next.delete("page");
      const s = tabStatuses[index];
      if (s) next.set("status", s);
      else next.delete("status");
      setSearchParams(next);
    },
    [tabStatuses, searchParams, setSearchParams]
  );

  const tabs = tabLabels.map((label) => ({ id: label.toLowerCase().replace(" ", "-"), content: label }));

  // ── Bulk selection ──────────────────────────────────────────────────────────
  const resourceIds = orders.map((o) => o.id);
  const { selectedResources, allResourcesSelected, handleSelectionChange, clearSelection } =
    useIndexResourceState(orders, { resourceIDResolver: (o) => o.id });

  const confirmedSelected = selectedResources.filter((id) => {
    const order = orders.find((o) => o.id === id);
    return order?.status === "CONFIRMED";
  });

  // ── Bulk send modal ─────────────────────────────────────────────────────────
  const [bulkModalOpen, setBulkModalOpen] = useState(false);
  const [bulkGmailId, setBulkGmailId] = useState(gmailAccounts[0]?.id ?? "");
  const [bulkMessage, setBulkMessage] = useState("");
  const [bulkResults, setBulkResults] = useState<{ orderId: string; success: boolean; error?: string }[] | null>(null);
  const bulkFetcher = useFetcher<{ results: { orderId: string; success: boolean; error?: string }[] }>();

  const openBulkModal = useCallback(() => {
    setBulkResults(null);
    setBulkModalOpen(true);
  }, []);

  const handleBulkSend = useCallback(() => {
    bulkFetcher.submit(
      { orderIds: confirmedSelected, gmailAccountId: bulkGmailId, customMessage: bulkMessage } as any,
      { method: "post", action: "/api/bulk-send-invoices", encType: "application/json" }
    );
  }, [confirmedSelected, bulkGmailId, bulkMessage, bulkFetcher]);

  // When bulk send completes, show results
  const bulkDone = bulkFetcher.state === "idle" && bulkFetcher.data != null;
  const shownResults = bulkDone ? (bulkFetcher.data?.results ?? []) : bulkResults;

  const gmailOptions = gmailAccounts.map((a) => ({
    value: a.id,
    label: a.displayName ? `${a.displayName} (${a.email})` : a.email,
  }));

  // ── Pagination ───────────────────────────────────────────────────────────────
  const goToPage = useCallback(
    (p: number) => {
      const next = new URLSearchParams(searchParams);
      next.set("page", String(p));
      setSearchParams(next);
    },
    [searchParams, setSearchParams]
  );

  // ── Row markup ───────────────────────────────────────────────────────────────
  const rowMarkup = orders.map((order, index) => {
    const badge = STATUS_BADGE[order.status as OrderStatus];
    return (
      <IndexTable.Row
        id={order.id}
        key={order.id}
        position={index}
        selected={selectedResources.includes(order.id)}
        onClick={() => navigate(`/app/orders/${order.id}`)}
      >
        <IndexTable.Cell>
          <Text as="span" variant="bodyMd" fontWeight="bold">
            {order.invoiceNumber || order.id.slice(-6).toUpperCase()}
          </Text>
        </IndexTable.Cell>
        <IndexTable.Cell>
          {(order as any).customer?.name ?? "—"}
        </IndexTable.Cell>
        <IndexTable.Cell>
          {(order as any).lineItems.length} item{(order as any).lineItems.length !== 1 ? "s" : ""}
        </IndexTable.Cell>
        <IndexTable.Cell>
          ${Number(order.total).toFixed(2)}
        </IndexTable.Cell>
        <IndexTable.Cell>
          <Badge tone={badge.tone}>{badge.label}</Badge>
        </IndexTable.Cell>
        <IndexTable.Cell>
          {new Date(order.createdAt).toLocaleDateString()}
        </IndexTable.Cell>
      </IndexTable.Row>
    );
  });

  return (
    <Page
      title="Orders"
      subtitle={`${total} order${total !== 1 ? "s" : ""}`}
      primaryAction={
        <Button variant="primary" url="/app/orders/new">
          New Order
        </Button>
      }
    >
      <Layout>
        {/* ── Filters ──────────────────────────────────────────── */}
        <Layout.Section>
          <Card>
            <BlockStack gap="300">
              <InlineStack gap="300" wrap>
                <div style={{ flex: "1", minWidth: "140px" }}>
                  <TextField
                    label="From date"
                    type="date"
                    value={dateFrom}
                    onChange={setDateFrom}
                    autoComplete="off"
                  />
                </div>
                <div style={{ flex: "1", minWidth: "140px" }}>
                  <TextField
                    label="To date"
                    type="date"
                    value={dateTo}
                    onChange={setDateTo}
                    autoComplete="off"
                  />
                </div>
                <div style={{ flex: "2", minWidth: "200px" }}>
                  <TextField
                    label="Customer name"
                    value={customerFilter}
                    onChange={setCustomerFilter}
                    placeholder="Search by customer name…"
                    autoComplete="off"
                  />
                </div>
              </InlineStack>
              <InlineStack gap="200">
                <Button onClick={applyFilters} size="slim">Apply Filters</Button>
                {(dateFrom || dateTo || customerFilter) && (
                  <Button onClick={clearFilters} size="slim" variant="plain">Clear</Button>
                )}
              </InlineStack>
            </BlockStack>
          </Card>
        </Layout.Section>

        {/* ── Table ────────────────────────────────────────────── */}
        <Layout.Section>
          <Card padding="0">
            <Tabs
              tabs={tabs}
              selected={selectedTabIndex < 0 ? 0 : selectedTabIndex}
              onSelect={handleTabChange}
            />
            <IndexTable
              resourceName={{ singular: "order", plural: "orders" }}
              itemCount={orders.length}
              headings={[
                { title: "Invoice #" },
                { title: "Customer" },
                { title: "Items" },
                { title: "Total" },
                { title: "Status" },
                { title: "Date" },
              ]}
              selectedItemsCount={allResourcesSelected ? "All" : selectedResources.length}
              onSelectionChange={handleSelectionChange}
              promotedBulkActions={[
                {
                  content: `Send Invoices (${confirmedSelected.length})`,
                  onAction: openBulkModal,
                  disabled: confirmedSelected.length === 0,
                },
              ]}
            >
              {rowMarkup}
            </IndexTable>
          </Card>
        </Layout.Section>

        {/* ── Pagination ───────────────────────────────────────── */}
        {pageCount > 1 && (
          <Layout.Section>
            <InlineStack align="center">
              <Pagination
                hasPrevious={page > 1}
                onPrevious={() => goToPage(page - 1)}
                hasNext={page < pageCount}
                onNext={() => goToPage(page + 1)}
                label={`Page ${page} of ${pageCount}`}
              />
            </InlineStack>
          </Layout.Section>
        )}

        {orders.length === 0 && (
          <Layout.Section>
            <Card>
              <BlockStack gap="400" align="center">
                <Text as="p" variant="bodyMd" tone="subdued">
                  No orders found.
                </Text>
                <Button url="/app/orders/new">Create Order</Button>
              </BlockStack>
            </Card>
          </Layout.Section>
        )}
      </Layout>

      {/* ── Bulk Send Modal ───────────────────────────────────── */}
      <Modal
        open={bulkModalOpen}
        onClose={() => { setBulkModalOpen(false); clearSelection(); }}
        title={`Send ${confirmedSelected.length} Invoice${confirmedSelected.length !== 1 ? "s" : ""}`}
        primaryAction={
          shownResults
            ? { content: "Done", onAction: () => { setBulkModalOpen(false); clearSelection(); } }
            : {
                content: "Send Invoices",
                onAction: handleBulkSend,
                loading: bulkFetcher.state !== "idle",
                disabled: !bulkGmailId || confirmedSelected.length === 0,
              }
        }
        secondaryActions={
          shownResults
            ? []
            : [{ content: "Cancel", onAction: () => setBulkModalOpen(false) }]
        }
      >
        <Modal.Section>
          {shownResults ? (
            <BlockStack gap="200">
              {shownResults.map((r) => {
                const order = orders.find((o) => o.id === r.orderId);
                const label = order?.invoiceNumber ?? r.orderId.slice(-6).toUpperCase();
                return (
                  <InlineStack key={r.orderId} gap="200" align="space-between">
                    <Text as="span">{label}</Text>
                    {r.success ? (
                      <Badge tone="success">Sent</Badge>
                    ) : (
                      <Badge tone="critical">{`Failed: ${r.error ?? "Unknown"}`}</Badge>
                    )}
                  </InlineStack>
                );
              })}
            </BlockStack>
          ) : (
            <BlockStack gap="400">
              {gmailAccounts.length === 0 ? (
                <Banner tone="warning">
                  <p>
                    No Gmail accounts connected.{" "}
                    <a href="/app/settings">Connect a Gmail account in Settings</a>.
                  </p>
                </Banner>
              ) : (
                <>
                  <Select
                    label="Send from"
                    options={gmailOptions}
                    value={bulkGmailId}
                    onChange={setBulkGmailId}
                  />
                  <TextField
                    label="Custom message (optional)"
                    value={bulkMessage}
                    onChange={setBulkMessage}
                    multiline={3}
                    placeholder="Add a personal note to include in each email…"
                    autoComplete="off"
                  />
                  <Text as="p" tone="subdued" variant="bodySm">
                    Only confirmed orders will receive invoices. {confirmedSelected.length} of{" "}
                    {selectedResources.length} selected order
                    {selectedResources.length !== 1 ? "s" : ""} will be sent.
                  </Text>
                </>
              )}
            </BlockStack>
          )}
        </Modal.Section>
      </Modal>
    </Page>
  );
}

export function ErrorBoundary() {
  const error = useRouteError();
  return (
    <div style={{ padding: "20px" }}>
      <h2>Something went wrong loading orders.</h2>
      <pre style={{ fontSize: "12px", color: "#bf0711" }}>{String(error)}</pre>
      <a href="/app/orders">Reload</a>
    </div>
  );
}
