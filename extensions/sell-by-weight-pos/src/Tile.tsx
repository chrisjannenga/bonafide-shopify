// @ts-nocheck -- @remote-ui/react bundles React 17 types, causing incompatibility with workspace React 18 types
import { render, Tile, useExtensionApi } from "@shopify/retail-ui-extensions-react";

function SellByWeightTile() {
  const { smartGrid } = useExtensionApi<"pos.home.tile.render">();

  return (
    <Tile
      title="Sell by Weight"
      subtitle="Weigh and price steak"
      enabled
      onPress={() => smartGrid.presentModal()}
    />
  );
}

render("pos.home.tile.render", () => <SellByWeightTile />);
