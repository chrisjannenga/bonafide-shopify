import type { LoaderFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import { Form, useLoaderData, useRouteError } from "@remix-run/react";
import {
  BlockStack,
  Button,
  Card,
  Grid,
  IndexTable,
  InlineStack,
  Layout,
  Link,
  Page,
  Text,
  TextField,
} from "@shopify/polaris";
import { useState } from "react";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);

  const sp = new URL(request.url).searchParams;
  const now = new Date();
  const defaultFrom = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29);

  const dateFrom = sp.get("dateFrom") ? new Date(sp.get("dateFrom")!) : defaultFrom;
  const dateTo = sp.get("dateTo") ? (() => { const d = new Date(sp.get("dateTo")!); d.setHours(23,59,59,999); return d; })() : now;

  const fromStr = sp.get("dateFrom") ?? dateFrom.toISOString().split("T")[0];
  const toStr = sp.get("dateTo") ?? dateTo.toISOString().split("T")[0];

  const where = {
    status: { not: "CANCELLED" as const },
    createdAt: { gte: dateFrom, lte: dateTo },
  };

  const [byProduct, byCustomerRaw, summary] = await Promise.all([
    prisma.weightLineItem.groupBy({
      by: ["productShopifyId", "productName"],
      where: { order: where },
      _sum: { total: true, weight: true },
      _count: { id: true },
      _avg: { pricePerUnit: true },
      orderBy: { _sum: { total: "desc" } },
    }),
    prisma.weightOrder.groupBy({
      by: ["customerId"],
      where: { ...where, customerId: { not: null } },
      _sum: { total: true },
      _count: { id: true },
      _max: { createdAt: true },
      orderBy: { _sum: { total: "desc" } },
    }),
    prisma.weightOrder.aggregate({
      where,
      _sum: { total: true },
      _count: { id: true },
    }),
  ]);

  // Resolve customer names
  const customerIds = byCustomerRaw.map((r) => r.customerId!).filter(Boolean);
  const customers = customerIds.length
    ? await prisma.customer.findMany({ where: { id: { in: customerIds } } })
    : [];
  const customerMap = Object.fromEntries(customers.map((c) => [c.id, c]));

  const byCustomer = byCustomerRaw.map((r) => ({
    customerId: r.customerId!,
    customerName: customerMap[r.customerId!]?.name ?? "Unknown",
    revenue: r._sum.total?.toNumber() ?? 0,
    orderCount: r._count.id,
    lastOrder: r._max.createdAt?.toISOString() ?? null,
  }));

  const weightByProduct = byProduct.map((r) => ({
    productShopifyId: r.productShopifyId,
    productName: r.productName,
    revenue: r._sum.total?.toNumber() ?? 0,
    weightSold: r._sum.weight?.toNumber() ?? 0,
    avgPricePerUnit: r._avg.pricePerUnit?.toNumber() ?? 0,
    orderCount: r._count.id,
  }));

  return json({
    fromStr,
    toStr,
    summary: {
      totalRevenue: summary._sum.total?.toNumber() ?? 0,
      totalOrders: summary._count.id,
    },
    byProduct: weightByProduct,
    byCustomer,
  });
};

export default function Analytics() {
  const { fromStr, toStr, summary, byProduct, byCustomer } = useLoaderData<typeof loader>();
  const [dateFrom, setDateFrom] = useState(fromStr);
  const [dateTo, setDateTo] = useState(toStr);

  const fmt = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

  const productRows = byProduct.map((p, i) => (
    <IndexTable.Row id={p.productShopifyId} key={p.productShopifyId} position={i}>
      <IndexTable.Cell>
        <Text as="span" fontWeight="semibold">{p.productName}</Text>
      </IndexTable.Cell>
      <IndexTable.Cell>{fmt(p.revenue)}</IndexTable.Cell>
      <IndexTable.Cell>{p.weightSold.toFixed(2)} lb</IndexTable.Cell>
      <IndexTable.Cell>{fmt(p.avgPricePerUnit)}/lb</IndexTable.Cell>
      <IndexTable.Cell>{p.orderCount}</IndexTable.Cell>
    </IndexTable.Row>
  ));

  const customerRows = byCustomer.map((c, i) => (
    <IndexTable.Row id={c.customerId} key={c.customerId} position={i}>
      <IndexTable.Cell>
        <Link url={`/app/customers/${c.customerId}`}>{c.customerName}</Link>
      </IndexTable.Cell>
      <IndexTable.Cell>{fmt(c.revenue)}</IndexTable.Cell>
      <IndexTable.Cell>{c.orderCount}</IndexTable.Cell>
      <IndexTable.Cell>
        {c.lastOrder ? new Date(c.lastOrder).toLocaleDateString() : "—"}
      </IndexTable.Cell>
    </IndexTable.Row>
  ));

  return (
    <Page title="Analytics">
      <Layout>
        {/* ── Date range filter ─────────────────────────────────── */}
        <Layout.Section>
          <Card>
            <Form method="get">
              <InlineStack gap="300" wrap align="end">
                <div style={{ flex: "1", minWidth: "140px" }}>
                  <TextField
                    label="From"
                    type="date"
                    name="dateFrom"
                    value={dateFrom}
                    onChange={setDateFrom}
                    autoComplete="off"
                  />
                </div>
                <div style={{ flex: "1", minWidth: "140px" }}>
                  <TextField
                    label="To"
                    type="date"
                    name="dateTo"
                    value={dateTo}
                    onChange={setDateTo}
                    autoComplete="off"
                  />
                </div>
                <div style={{ paddingTop: "24px" }}>
                  <Button submit>Apply</Button>
                </div>
              </InlineStack>
            </Form>
          </Card>
        </Layout.Section>

        {/* ── Summary cards ─────────────────────────────────────── */}
        <Layout.Section>
          <Grid>
            <Grid.Cell columnSpan={{ xs: 6, sm: 3, md: 3, lg: 6, xl: 6 }}>
              <Card>
                <BlockStack gap="200">
                  <Text as="h3" variant="headingMd">Total Revenue</Text>
                  <Text as="p" variant="heading2xl">{fmt(summary.totalRevenue)}</Text>
                  <Text as="p" tone="subdued" variant="bodySm">Excludes cancelled orders</Text>
                </BlockStack>
              </Card>
            </Grid.Cell>
            <Grid.Cell columnSpan={{ xs: 6, sm: 3, md: 3, lg: 6, xl: 6 }}>
              <Card>
                <BlockStack gap="200">
                  <Text as="h3" variant="headingMd">Total Orders</Text>
                  <Text as="p" variant="heading2xl">{summary.totalOrders}</Text>
                  <Text as="p" tone="subdued" variant="bodySm">Excludes cancelled orders</Text>
                </BlockStack>
              </Card>
            </Grid.Cell>
          </Grid>
        </Layout.Section>

        {/* ── Revenue by product ────────────────────────────────── */}
        <Layout.Section>
          <Card padding="0">
            <div style={{ padding: "16px 20px 0" }}>
              <Text as="h2" variant="headingMd">Revenue by Product</Text>
            </div>
            <IndexTable
              resourceName={{ singular: "product", plural: "products" }}
              itemCount={byProduct.length}
              headings={[
                { title: "Product" },
                { title: "Revenue" },
                { title: "Weight Sold" },
                { title: "Avg $/unit" },
                { title: "Orders" },
              ]}
              selectable={false}
            >
              {productRows}
            </IndexTable>
            {byProduct.length === 0 && (
              <div style={{ padding: "20px" }}>
                <Text as="p" tone="subdued">No data for this period.</Text>
              </div>
            )}
          </Card>
        </Layout.Section>

        {/* ── Revenue by customer ───────────────────────────────── */}
        <Layout.Section>
          <Card padding="0">
            <div style={{ padding: "16px 20px 0" }}>
              <Text as="h2" variant="headingMd">Revenue by Customer</Text>
            </div>
            <IndexTable
              resourceName={{ singular: "customer", plural: "customers" }}
              itemCount={byCustomer.length}
              headings={[
                { title: "Customer" },
                { title: "Revenue" },
                { title: "Orders" },
                { title: "Last Order" },
              ]}
              selectable={false}
            >
              {customerRows}
            </IndexTable>
            {byCustomer.length === 0 && (
              <div style={{ padding: "20px" }}>
                <Text as="p" tone="subdued">No data for this period.</Text>
              </div>
            )}
          </Card>
        </Layout.Section>
      </Layout>
    </Page>
  );
}

export function ErrorBoundary() {
  const error = useRouteError();
  return (
    <div style={{ padding: "20px" }}>
      <h2>Something went wrong loading analytics.</h2>
      <pre style={{ fontSize: "12px", color: "#bf0711" }}>{String(error)}</pre>
      <a href="/app">Back to dashboard</a>
    </div>
  );
}
