import type { ActionFunctionArgs } from "@remix-run/node";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { topic, shop, session, payload } = await authenticate.webhook(request);

  switch (topic) {
    case "APP_UNINSTALLED":
      if (session) {
        await prisma.session.deleteMany({ where: { shop } });
      }
      break;

    case "ORDERS_PAID": {
      const shopifyOrderId = `gid://shopify/Order/${(payload as any).id}`;
      await prisma.weightOrder.updateMany({
        where: { shopifyOrderId },
        data: { status: "PAID" },
      });
      break;
    }

    case "ORDERS_CANCELLED": {
      const shopifyOrderId = `gid://shopify/Order/${(payload as any).id}`;
      await prisma.weightOrder.updateMany({
        where: { shopifyOrderId },
        data: { status: "CANCELLED" },
      });
      break;
    }

    default:
      throw new Response("Unhandled webhook topic", { status: 404 });
  }

  throw new Response(null, { status: 200 });
};
