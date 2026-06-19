import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import { useFetcher, useLoaderData } from "@remix-run/react";
import {
  Badge,
  BlockStack,
  Button,
  Card,
  IndexTable,
  InlineStack,
  Layout,
  Page,
  Text,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";

// GraphQL query to pull products from Shopify
const PRODUCTS_QUERY = `
  query GetProducts($first: Int!) {
    products(first: $first) {
      edges {
        node {
          id
          title
          variants(first: 10) {
            edges {
              node {
                id
                title
                price
              }
            }
          }
        }
      }
    }
  }
`;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin } = await authenticate.admin(request);

  const [shopifyResponse, configs] = await Promise.all([
    admin.graphql(PRODUCTS_QUERY, { variables: { first: 50 } }),
    prisma.productPriceConfig.findMany({ where: { active: true } }),
  ]);

  const data = await shopifyResponse.json();
  const products = data.data?.products?.edges?.map((e: any) => e.node) ?? [];

  const configMap = new Map(configs.map((c) => [c.variantShopifyId, c]));

  return json({ products, configMap: Object.fromEntries(configMap) });
};

export const action = async ({ request }: ActionFunctionArgs) => {
  await authenticate.admin(request);
  const formData = await request.formData();
  const intent = formData.get("intent") as string;

  if (intent === "save") {
    const variantShopifyId = formData.get("variantShopifyId") as string;
    const productShopifyId = formData.get("productShopifyId") as string;
    const productName = formData.get("productName") as string;
    const variantName = formData.get("variantName") as string;
    const pricePerUnit = parseFloat(formData.get("pricePerUnit") as string);
    const unit = formData.get("unit") as "LB" | "OZ" | "KG" | "G";

    await prisma.productPriceConfig.upsert({
      where: { variantShopifyId },
      update: { pricePerUnit, unit, productName, variantName },
      create: {
        productShopifyId,
        variantShopifyId,
        productName,
        variantName,
        pricePerUnit,
        unit,
      },
    });

    return json({ ok: true });
  }

  return json({ ok: false, error: "Unknown intent" });
};

export default function ProductsIndex() {
  const { products, configMap } = useLoaderData<typeof loader>();

  return (
    <Page title="Product Price Configuration">
      <Layout>
        <Layout.Section>
          <Card>
            <BlockStack gap="400">
              <Text as="p" variant="bodyMd">
                Set the price per pound (or other unit) for each product
                variant. These prices are used when creating weight-based orders
                and on the POS.
              </Text>
            </BlockStack>
          </Card>
        </Layout.Section>
        <Layout.Section>
          {products.map((product: any) => (
            <ProductCard
              key={product.id}
              product={product}
              configMap={configMap}
            />
          ))}
        </Layout.Section>
      </Layout>
    </Page>
  );
}

function ProductCard({
  product,
  configMap,
}: {
  product: any;
  configMap: Record<string, any>;
}) {
  const fetcher = useFetcher();

  return (
    <Card key={product.id}>
      <BlockStack gap="300">
        <Text as="h3" variant="headingMd">
          {product.title}
        </Text>
        <IndexTable
          resourceName={{ singular: "variant", plural: "variants" }}
          itemCount={product.variants.edges.length}
          headings={[
            { title: "Variant" },
            { title: "Shopify Price" },
            { title: "Price / Unit" },
            { title: "Unit" },
            { title: "" },
          ]}
          selectable={false}
        >
          {product.variants.edges.map(({ node: variant }: any, index: number) => {
            const config = configMap[variant.id];
            return (
              <IndexTable.Row id={variant.id} key={variant.id} position={index}>
                <IndexTable.Cell>{variant.title}</IndexTable.Cell>
                <IndexTable.Cell>${variant.price}</IndexTable.Cell>
                <IndexTable.Cell>
                  <fetcher.Form method="post">
                    <input type="hidden" name="intent" value="save" />
                    <input type="hidden" name="variantShopifyId" value={variant.id} />
                    <input type="hidden" name="productShopifyId" value={product.id} />
                    <input type="hidden" name="productName" value={product.title} />
                    <input type="hidden" name="variantName" value={variant.title} />
                    <InlineStack gap="200" align="start">
                      <input
                        name="pricePerUnit"
                        type="number"
                        step="0.01"
                        min="0"
                        defaultValue={config?.pricePerUnit ?? ""}
                        placeholder="0.00"
                        style={{ width: "80px", padding: "4px 8px" }}
                      />
                      <select
                        name="unit"
                        defaultValue={config?.unit ?? "LB"}
                        style={{ padding: "4px 8px" }}
                      >
                        <option value="LB">per LB</option>
                        <option value="OZ">per OZ</option>
                        <option value="KG">per KG</option>
                        <option value="G">per G</option>
                      </select>
                      <Button submit size="slim" loading={fetcher.state === "submitting"}>
                        Save
                      </Button>
                    </InlineStack>
                  </fetcher.Form>
                </IndexTable.Cell>
                <IndexTable.Cell>
                  {config ? (
                    <Badge tone="success">Configured</Badge>
                  ) : (
                    <Badge>Not set</Badge>
                  )}
                </IndexTable.Cell>
              </IndexTable.Row>
            );
          })}
        </IndexTable>
      </BlockStack>
    </Card>
  );
}
