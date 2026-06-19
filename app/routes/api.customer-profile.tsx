import type { LoaderFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";

export interface CustomerPriceOverride {
  variantShopifyId: string;
  pricePerUnit: string;
  unit: string;
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);
  const url = new URL(request.url);
  const shopifyCustomerId = url.searchParams.get("shopifyCustomerId");

  if (!shopifyCustomerId) {
    return json({ customerId: null, priceLists: [] as CustomerPriceOverride[] });
  }

  const customer = await prisma.customer.findUnique({
    where: { shopifyCustomerId },
    include: { priceLists: true },
  });

  return json({
    customerId: customer?.id ?? null,
    priceLists: (customer?.priceLists ?? []).map((pl) => ({
      variantShopifyId: pl.variantShopifyId ?? "",
      pricePerUnit: pl.pricePerUnit.toString(),
      unit: pl.unit,
    })) as CustomerPriceOverride[],
  });
};
