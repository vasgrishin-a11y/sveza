import { readFileSync } from "node:fs";
import { parseCSV } from "../../src/model/data";
/** Only the three FSF movements from the supplied order-576 export. Production
 * resource rows are not additive shipment quantities. No test-only app importer. */
export function order576Graph() {
  const rows = parseCSV(
    readFileSync("tests/fixtures/chain-576-logistics.csv", "utf8"),
  );
  return {
    nodes: [
      {
        key: "UR",
        title: "UR",
        role: "Производство",
        logisticsRole: "plant",
        locations: ["UR", "UR_FG"],
        classicLevel: 2,
      },
      {
        key: "W_KA",
        title: "W_KA",
        role: "Распределительный центр",
        logisticsRole: "warehouse",
        locations: ["W_KA"],
        classicLevel: 1,
      },
      {
        key: "C011",
        title: "C011",
        role: "Покупатель",
        logisticsRole: "customer",
        locations: ["C011"],
        classicLevel: 0,
      },
    ],
    edges: rows.map((row) => {
      const [from, to] = row["Маршрут"].split(/\s*→\s*/);
      return {
        key: row["ID операции"],
        // Reproduce a sourcing-tree parent wrongly used as the shipment origin.
        from: "UR",
        to: to.split(" ")[0],
        physicalLeg: {
          from,
          to: to.split(" ")[0],
          kind: to.startsWith("C") ? "customer-shipment" : "transfer",
          item: row["Материал"],
        },
        v: Number(row["Объём, т"]),
        unit: "т",
        cost: Number(row["Затраты"]),
        tm: row["Маршрут"].includes("RAIL") ? "RAIL" : "TRUCK",
        details: [row["Маршрут"]],
      };
    }),
  };
}
