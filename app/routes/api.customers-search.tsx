import type { LoaderFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import { authenticate } from "../shopify.server";

const SEARCH_CUSTOMERS = `
  query SearchCustomers($query: String!, $first: Int!) {
    customers(first: $first, query: $query) {
      edges {
        node {
          id
          firstName
          lastName
          email
          phone
        }
      }
    }
  }
`;

export interface CustomerSearchResult {
  shopifyId: string;
  displayName: string;
  email: string;
  phone: string | null;
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  const url = new URL(request.url);
  const q = url.searchParams.get("q") ?? "";

  if (q.length < 2) {
    return json({ customers: [] as CustomerSearchResult[] });
  }

  const response = await admin.graphql(SEARCH_CUSTOMERS, {
    variables: { query: q, first: 10 },
  });
  const data = await response.json();

  const customers: CustomerSearchResult[] = (
    data.data?.customers?.edges ?? []
  ).map(({ node }: any) => ({
    shopifyId: node.id as string,
    displayName:
      [node.firstName, node.lastName].filter(Boolean).join(" ") || node.email,
    email: node.email as string,
    phone: (node.phone as string) ?? null,
  }));

  return json({ customers });
};
