import type { LoaderFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import { useLoaderData } from "@remix-run/react";
import {
  Badge,
  Button,
  Card,
  IndexTable,
  Layout,
  Page,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);

  const customers = await prisma.customer.findMany({
    orderBy: { name: "asc" },
    include: { _count: { select: { orders: true } } },
  });

  return json({ customers });
};

export default function CustomersIndex() {
  const { customers } = useLoaderData<typeof loader>();

  const rowMarkup = customers.map((customer, index) => (
    <IndexTable.Row id={customer.id} key={customer.id} position={index}>
      <IndexTable.Cell>{customer.name}</IndexTable.Cell>
      <IndexTable.Cell>{customer.email}</IndexTable.Cell>
      <IndexTable.Cell>
        <Badge tone={customer.type === "RESTAURANT" ? "info" : undefined}>
          {customer.type === "RESTAURANT" ? "Restaurant" : "Retail"}
        </Badge>
      </IndexTable.Cell>
      <IndexTable.Cell>{customer._count.orders}</IndexTable.Cell>
      <IndexTable.Cell>
        <Button size="slim" url={`/app/customers/${customer.id}`}>
          View
        </Button>
      </IndexTable.Cell>
    </IndexTable.Row>
  ));

  return (
    <Page
      title="Customers"
      primaryAction={
        <Button variant="primary" url="/app/customers/new">
          Add Customer
        </Button>
      }
    >
      <Layout>
        <Layout.Section>
          <Card padding="0">
            <IndexTable
              resourceName={{ singular: "customer", plural: "customers" }}
              itemCount={customers.length}
              headings={[
                { title: "Name" },
                { title: "Email" },
                { title: "Type" },
                { title: "Orders" },
                { title: "" },
              ]}
              selectable={false}
            >
              {rowMarkup}
            </IndexTable>
          </Card>
        </Layout.Section>
      </Layout>
    </Page>
  );
}
