import type { LoaderFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import { useLoaderData } from "@remix-run/react";
import {
  BlockStack,
  Box,
  Card,
  Grid,
  Layout,
  Link,
  Page,
  Text,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;

  const [orderCount, restaurantCount, pendingInvoices] = await Promise.all([
    prisma.weightOrder.count({ where: { status: { not: "CANCELLED" } } }),
    prisma.customer.count({ where: { type: "RESTAURANT" } }),
    prisma.weightOrder.count({
      where: { status: "CONFIRMED", invoiceSentAt: null },
    }),
  ]);

  return json({ shop, orderCount, restaurantCount, pendingInvoices });
};

export default function Index() {
  const { shop, orderCount, restaurantCount, pendingInvoices } =
    useLoaderData<typeof loader>();

  return (
    <Page title="Bonafide Dashboard">
      <Layout>
        <Layout.Section>
          <Grid>
            <Grid.Cell columnSpan={{ xs: 6, sm: 3, md: 3, lg: 4, xl: 4 }}>
              <Card>
                <BlockStack gap="200">
                  <Text as="h3" variant="headingMd">
                    Total Orders
                  </Text>
                  <Text as="p" variant="heading2xl">
                    {orderCount}
                  </Text>
                  <Link url="/app/orders">View all orders →</Link>
                </BlockStack>
              </Card>
            </Grid.Cell>
            <Grid.Cell columnSpan={{ xs: 6, sm: 3, md: 3, lg: 4, xl: 4 }}>
              <Card>
                <BlockStack gap="200">
                  <Text as="h3" variant="headingMd">
                    Restaurant Clients
                  </Text>
                  <Text as="p" variant="heading2xl">
                    {restaurantCount}
                  </Text>
                  <Link url="/app/customers">Manage clients →</Link>
                </BlockStack>
              </Card>
            </Grid.Cell>
            <Grid.Cell columnSpan={{ xs: 6, sm: 3, md: 3, lg: 4, xl: 4 }}>
              <Card>
                <BlockStack gap="200">
                  <Text as="h3" variant="headingMd">
                    Pending Invoices
                  </Text>
                  <Text
                    as="p"
                    variant="heading2xl"
                    tone={pendingInvoices > 0 ? "caution" : undefined}
                  >
                    {pendingInvoices}
                  </Text>
                  <Link url="/app/orders?status=CONFIRMED">
                    Send invoices →
                  </Link>
                </BlockStack>
              </Card>
            </Grid.Cell>
          </Grid>
        </Layout.Section>

        <Layout.Section>
          <Card>
            <BlockStack gap="400">
              <Text as="h2" variant="headingLg">
                Quick Actions
              </Text>
              <BlockStack gap="200">
                <Link url="/app/orders/new">
                  + Create new weight-based order
                </Link>
                <Link url="/app/customers/new">+ Add restaurant client</Link>
                <Link url="/app/products">Configure product prices</Link>
                <Link url="/app/settings">Invoice &amp; email settings</Link>
              </BlockStack>
            </BlockStack>
          </Card>
        </Layout.Section>

        <Layout.Section>
          <Box paddingBlockEnd="400">
            <Text as="p" variant="bodySm" tone="subdued">
              Connected store: {shop}
            </Text>
          </Box>
        </Layout.Section>
      </Layout>
    </Page>
  );
}
