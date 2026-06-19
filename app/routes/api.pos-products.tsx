import { json } from "@remix-run/node";
import prisma from "../db.server";

export const loader = async () => {
  const products = await prisma.productPriceConfig.findMany({
    where: { active: true },
    orderBy: { productName: "asc" },
    select: {
      variantShopifyId: true,
      productName: true,
      variantName: true,
      pricePerUnit: true,
      unit: true,
    },
  });

  return json(
    products.map((p) => ({ ...p, pricePerUnit: p.pricePerUnit.toString() })),
    {
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET",
        "Access-Control-Allow-Headers": "Content-Type",
      },
    }
  );
};
