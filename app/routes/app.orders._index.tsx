import type { LoaderFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import { useLoaderData, useNavigate } from "@remix-run/react";
import {
  Badge,
  BlockStack,
  Button,
  Card,
  IndexTable,
  Layout,
  Page,
  Text,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import type { OrderStatus } from "@prisma/client";

const STATUS_BADGE: Record<OrderStatus, { tone: "info" | "success" | "warning" | "critical" | undefined; label: string }> = {
  DRAFT:         { tone: "info",     label: "Draft" },
  CONFIRMED:     { tone: "warning",  label: "Confirmed" },
  INVOICE_SENT:  { tone: "info",     label: "Invoice Sent" },
  PAID:          { tone: "success",  label: "Paid" },
  CANCELLED:     { tone: "critical", label: "Cancelled" },
};

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);

  const orders = await prisma.weightOrder.findMany({
    orderBy: { createdAt: "desc" },
    take: 50,
    include: { customer: true, lineItems: true },
  });

  return json({ orders });
};

export default function OrdersIndex() {
  const { orders } = useLoaderData<typeof loader>();
  const navigate = useNavigate();

  const rowMarkup = orders.map((order, index) => {
    const badge = STATUS_BADGE[order.status as OrderStatus];
    return (
      <IndexTable.Row
        id={order.id}
        key={order.id}
        position={index}
        onClick={() => navigate(`/app/orders/${order.id}`)}
      >
        <IndexTable.Cell>
          <Text as="span" variant="bodyMd" fontWeight="bold">
            {order.invoiceNumber || order.id.slice(-6).toUpperCase()}
          </Text>
        </IndexTable.Cell>
        <IndexTable.Cell>
          {order.customer?.name ?? "—"}
        </IndexTable.Cell>
        <IndexTable.Cell>
          {order.lineItems.length} item{order.lineItems.length !== 1 ? "s" : ""}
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
      primaryAction={
        <Button variant="primary" url="/app/orders/new">
          New Order
        </Button>
      }
    >
      <Layout>
        <Layout.Section>
          <Card padding="0">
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
              selectable={false}
            >
              {rowMarkup}
            </IndexTable>
          </Card>
        </Layout.Section>
        {orders.length === 0 && (
          <Layout.Section>
            <Card>
              <BlockStack gap="400" align="center">
                <Text as="p" variant="bodyMd" tone="subdued">
                  No orders yet. Create your first weight-based order.
                </Text>
                <Button url="/app/orders/new">Create Order</Button>
              </BlockStack>
            </Card>
          </Layout.Section>
        )}
      </Layout>
    </Page>
  );
}
