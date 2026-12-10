import { describe, expect, it } from "vitest";
import {
  DiscountApplicationStrategy,
  type FunctionRunResult,
  type RunInput,
} from "../generated/api";
import { run } from "./run";

type CartLine = RunInput["cart"]["lines"][number];
// CartLine itself isn't a discriminated union — only its `merchandise` field is
// (see generated/api.ts) — so Extract<CartLine, {...}> always resolved to
// `never` (a union is assignable to a shape only if EVERY member satisfies it,
// which the CustomProduct member never does for a ProductVariant-shaped
// constraint, and vice versa). Narrow the `merchandise` field directly instead.
type ProductVariantLine = Omit<CartLine, "merchandise"> & {
  merchandise: Extract<CartLine["merchandise"], { __typename: "ProductVariant" }>;
};
type CustomProductLine = Omit<CartLine, "merchandise"> & {
  merchandise: Extract<CartLine["merchandise"], { __typename?: "CustomProduct" }>;
};
type TierConfig = {
  qty: number;
  percent: number;
  discount_label?: string;
};

const EMPTY_DISCOUNT: FunctionRunResult = {
  discountApplicationStrategy: DiscountApplicationStrategy.All,
  discounts: [],
};

const DEFAULT_TIERS = [
  { qty: 1, percent: 0, discount_label: "" },
  { qty: 2, percent: 15, discount_label: "2+ for 15% off" },
  { qty: 3, percent: 20, discount_label: "3+ for 20% off" },
] satisfies TierConfig[];

function productLine({
  id,
  productId,
  quantity = 1,
  total,
  tiers = DEFAULT_TIERS,
  bundleItem = false,
  quizBundleId,
  nektarGlp1,
  landingSource,
  subscription = false,
}: {
  id: string;
  productId: string;
  quantity?: number;
  total: string;
  tiers?: unknown;
  bundleItem?: boolean;
  quizBundleId?: string;
  nektarGlp1?: string;
  landingSource?: string;
  subscription?: boolean;
}): ProductVariantLine {
  return {
    __typename: "CartLine",
    id,
    quantity,
    sellingPlanAllocation: subscription
      ? { __typename: "SellingPlanAllocation", sellingPlan: { __typename: "SellingPlan", id: "gid://shopify/SellingPlan/1" } }
      : null,
    cost: {
      __typename: "CartLineCost",
      totalAmount: {
        __typename: "MoneyV2",
        amount: total,
      },
    },
    bundleItem: bundleItem
      ? {
          __typename: "Attribute",
          value: "true",
        }
      : null,
    quizBundleId: quizBundleId
      ? {
          __typename: "Attribute",
          value: quizBundleId,
        }
      : null,
    nektarGlp1: nektarGlp1
      ? {
          __typename: "Attribute",
          value: nektarGlp1,
        }
      : null,
    landingSource: landingSource
      ? {
          __typename: "Attribute",
          value: landingSource,
        }
      : null,
    merchandise: {
      __typename: "ProductVariant",
      product: {
        __typename: "Product",
        id: productId,
        metafield:
          tiers == null
            ? null
            : {
                __typename: "Metafield",
                jsonValue: tiers,
              },
      },
    },
  };
}

function customProductLine(id: string, quantity = 1, total = "10.00"): CustomProductLine {
  return {
    __typename: "CartLine",
    id,
    quantity,
    cost: {
      __typename: "CartLineCost",
      totalAmount: {
        __typename: "MoneyV2",
        amount: total,
      },
    },
    bundleItem: null,
    quizBundleId: null,
    nektarGlp1: null,
    merchandise: {
      __typename: "CustomProduct",
    },
  };
}

function input(lines: CartLine[], config?: Record<string, unknown>): RunInput {
  return {
    __typename: "Input",
    discountNode: {
      __typename: "DiscountNode",
      metafield:
        config == null
          ? null
          : {
              __typename: "Metafield",
              jsonValue: config,
            },
    },
    cart: {
      __typename: "Cart",
      lines,
    },
  };
}

function discount(lineId: string, amount: string, message: string) {
  return {
    targets: [{ cartLine: { id: lineId } }],
    value: { fixedAmount: { amount } },
    message,
  };
}

describe("volume discount", () => {
  describe("tier selection (per product)", () => {
    it("does not discount a single eligible item because the qty 1 tier is 0%", () => {
      expect(
        run(
          input([
            productLine({
              id: "line-1",
              productId: "product-1",
              total: "10.00",
            }),
          ]),
        ),
      ).toEqual(EMPTY_DISCOUNT);
    });

    it("does NOT apply a tier across different eligible products (each product is scoped independently)", () => {
      expect(
        run(
          input([
            productLine({
              id: "line-1",
              productId: "product-1",
              total: "10.00",
            }),
            productLine({
              id: "line-2",
              productId: "product-2",
              total: "20.00",
            }),
            productLine({
              id: "line-3",
              productId: "product-3",
              total: "30.00",
            }),
          ]),
        ),
      ).toEqual(EMPTY_DISCOUNT);
    });

    it("applies the qty 2 tier across two lines of the SAME product (e.g. two different flavors)", () => {
      expect(
        run(
          input([
            productLine({
              id: "line-1",
              productId: "product-1",
              total: "10.00",
            }),
            productLine({
              id: "line-2",
              productId: "product-1",
              total: "20.00",
            }),
          ]),
        ),
      ).toEqual({
        discountApplicationStrategy: DiscountApplicationStrategy.All,
        discounts: [
          discount("line-1", "1.50", "2+ for 15% off"),
          discount("line-2", "3.00", "2+ for 15% off"),
        ],
      });
    });

    it("applies the qty 3 tier across three lines of the SAME product", () => {
      expect(
        run(
          input([
            productLine({
              id: "line-1",
              productId: "product-1",
              total: "10.00",
            }),
            productLine({
              id: "line-2",
              productId: "product-1",
              total: "20.00",
            }),
            productLine({
              id: "line-3",
              productId: "product-1",
              total: "30.00",
            }),
          ]),
        ),
      ).toEqual({
        discountApplicationStrategy: DiscountApplicationStrategy.All,
        discounts: [
          discount("line-1", "2.00", "3+ for 20% off"),
          discount("line-2", "4.00", "3+ for 20% off"),
          discount("line-3", "6.00", "3+ for 20% off"),
        ],
      });
    });

    it("keeps two different products' tier groups fully independent in the same cart", () => {
      const result = run(
        input([
          // product-1: 2 units -> hits the 15% tier
          productLine({ id: "a-1", productId: "product-1", total: "10.00" }),
          productLine({ id: "a-2", productId: "product-1", total: "10.00" }),
          // product-2: 1 unit -> no tier
          productLine({ id: "b-1", productId: "product-2", total: "50.00" }),
        ]),
      );

      expect(result).toEqual({
        discountApplicationStrategy: DiscountApplicationStrategy.All,
        discounts: [
          discount("a-1", "1.50", "2+ for 15% off"),
          discount("a-2", "1.50", "2+ for 15% off"),
        ],
      });
    });

    it("counts quantity on a single eligible line toward that product's own quantity", () => {
      expect(
        run(
          input([
            productLine({
              id: "line-1",
              productId: "product-1",
              quantity: 2,
              total: "30.00",
            }),
          ]),
        ),
      ).toEqual({
        discountApplicationStrategy: DiscountApplicationStrategy.All,
        discounts: [discount("line-1", "4.50", "2+ for 15% off")],
      });
    });

    it("accepts metafield tiers when Shopify returns jsonValue as a JSON string", () => {
      expect(
        run(
          input([
            productLine({
              id: "line-1",
              productId: "product-1",
              total: "10.00",
              tiers: JSON.stringify(DEFAULT_TIERS),
            }),
            productLine({
              id: "line-2",
              productId: "product-1",
              total: "10.00",
              tiers: JSON.stringify(DEFAULT_TIERS),
            }),
          ]),
        ),
      ).toEqual({
        discountApplicationStrategy: DiscountApplicationStrategy.All,
        discounts: [
          discount("line-1", "1.50", "2+ for 15% off"),
          discount("line-2", "1.50", "2+ for 15% off"),
        ],
      });
    });

    it("chooses the highest matching quantity even when tiers are unsorted", () => {
      const unsortedTiers = [
        { qty: 3, percent: 20, discount_label: "3+ for 20% off" },
        { qty: 1, percent: 0, discount_label: "" },
        { qty: 2, percent: 15, discount_label: "2+ for 15% off" },
      ] satisfies TierConfig[];

      expect(
        run(
          input([
            productLine({
              id: "line-1",
              productId: "product-1",
              total: "10.00",
              tiers: unsortedTiers,
            }),
            productLine({
              id: "line-2",
              productId: "product-1",
              total: "10.00",
              tiers: unsortedTiers,
            }),
            productLine({
              id: "line-3",
              productId: "product-1",
              total: "10.00",
              tiers: unsortedTiers,
            }),
          ]),
        ),
      ).toEqual({
        discountApplicationStrategy: DiscountApplicationStrategy.All,
        discounts: [
          discount("line-1", "2.00", "3+ for 20% off"),
          discount("line-2", "2.00", "3+ for 20% off"),
          discount("line-3", "2.00", "3+ for 20% off"),
        ],
      });
    });

    it("uses the highest percent when two matching tiers have the same quantity", () => {
      const duplicateQtyTiers = [
        { qty: 2, percent: 10, discount_label: "2+ for 10% off" },
        { qty: 2, percent: 15, discount_label: "2+ for 15% off" },
      ] satisfies TierConfig[];

      expect(
        run(
          input([
            productLine({
              id: "line-1",
              productId: "product-1",
              total: "10.00",
              tiers: duplicateQtyTiers,
            }),
            productLine({
              id: "line-2",
              productId: "product-1",
              total: "10.00",
              tiers: duplicateQtyTiers,
            }),
          ]),
        ),
      ).toEqual({
        discountApplicationStrategy: DiscountApplicationStrategy.All,
        discounts: [
          discount("line-1", "1.50", "2+ for 15% off"),
          discount("line-2", "1.50", "2+ for 15% off"),
        ],
      });
    });
  });

  describe("eligibility guards", () => {
    it("does not count lines without the volume discount metafield", () => {
      expect(
        run(
          input([
            productLine({
              id: "line-1",
              productId: "product-1",
              total: "10.00",
            }),
            productLine({
              id: "line-2",
              productId: "product-1",
              total: "20.00",
              tiers: null,
            }),
          ]),
        ),
      ).toEqual(EMPTY_DISCOUNT);
    });

    it("does not count bundle builder lines even when their products have volume tiers", () => {
      expect(
        run(
          input([
            productLine({
              id: "line-1",
              productId: "product-1",
              total: "10.00",
              bundleItem: true,
            }),
            productLine({
              id: "line-2",
              productId: "product-1",
              total: "20.00",
              bundleItem: true,
            }),
          ]),
        ),
      ).toEqual(EMPTY_DISCOUNT);
    });

    it("applies volume tiers to non-bundle lines while ignoring bundle builder lines in the same cart", () => {
      expect(
        run(
          input([
            productLine({
              id: "bundle-line-1",
              productId: "bundle-product-1",
              total: "10.00",
              bundleItem: true,
            }),
            productLine({
              id: "bundle-line-2",
              productId: "bundle-product-1",
              total: "20.00",
              bundleItem: true,
            }),
            productLine({
              id: "pdp-line-1",
              productId: "pdp-product-1",
              total: "10.00",
            }),
            productLine({
              id: "pdp-line-2",
              productId: "pdp-product-1",
              total: "20.00",
            }),
          ]),
        ),
      ).toEqual({
        discountApplicationStrategy: DiscountApplicationStrategy.All,
        discounts: [
          discount("pdp-line-1", "1.50", "2+ for 15% off"),
          discount("pdp-line-2", "3.00", "2+ for 15% off"),
        ],
      });
    });

    it("ignores Protein edu landing lines (__landing_source=protein-edu-lp) but not other landings", () => {
      expect(
        run(
          input([
            productLine({ id: "edu-line", productId: "product-1", quantity: 3, total: "134.97", landingSource: "protein-edu-lp" }),
            productLine({ id: "other-landing", productId: "product-2", quantity: 2, total: "20.00", landingSource: "protein-complete-lp" }),
          ]),
        ),
      ).toEqual({
        discountApplicationStrategy: DiscountApplicationStrategy.All,
        discounts: [discount("other-landing", "3.00", "2+ for 15% off")],
      });
      expect(
        run(input([productLine({ id: "edu-only", productId: "product-1", quantity: 3, total: "134.97", landingSource: "protein-edu-lp" })])),
      ).toEqual(EMPTY_DISCOUNT);
    });

    it.each(["protein-edu-lp-b", "protein-pdp-b", "metabolism-pdp-b", "greens-pdp-b", "hydration-pdp-b", "creatine-pdp-b", "acv-pdp-b", "detox-pdp-b", "energy-pdp-b", "her-pdp-b"])(
      "ignores B arm lines tagged %s",
      (landingSource) => {
        expect(
          run(input([productLine({ id: "b-line", productId: "product-1", quantity: 3, total: "134.97", landingSource })])),
        ).toEqual(EMPTY_DISCOUNT);
      },
    );

    it("PDP B lines of different products count together: 1 + 1 gets 15% each", () => {
      expect(
        run(
          input([
            productLine({ id: "met", productId: "product-1", quantity: 1, total: "49.99", landingSource: "metabolism-pdp-b" }),
            productLine({ id: "pro", productId: "product-2", quantity: 1, total: "49.99", landingSource: "protein-pdp-b" }),
          ]),
        ),
      ).toEqual({
        discountApplicationStrategy: DiscountApplicationStrategy.All,
        discounts: [discount("met", "7.50", "Volume Discount"), discount("pro", "7.50", "Volume Discount")],
      });
    });

    it("PDP B: three units across products get 20%, on the subscription price too", () => {
      expect(
        run(
          input([
            productLine({ id: "met", productId: "product-1", quantity: 1, total: "44.99", landingSource: "metabolism-pdp-b" }),
            productLine({ id: "gre", productId: "product-2", quantity: 1, total: "49.99", landingSource: "greens-pdp-b" }),
            productLine({ id: "hyd", productId: "product-3", quantity: 1, total: "39.99", landingSource: "hydration-pdp-b" }),
          ]),
        ),
      ).toEqual({
        discountApplicationStrategy: DiscountApplicationStrategy.All,
        discounts: [discount("met", "9.00", "Volume Discount"), discount("gre", "10.00", "Volume Discount"), discount("hyd", "8.00", "Volume Discount")],
      });
    });

    it("PDP B: a product already at the combined tier is left to Promo Engine", () => {
      // 2 Protein (own tier 15%) + 1 Metabolism: 3 units = 20% for both, the 2-pack moves up too.
      expect(
        run(
          input([
            productLine({ id: "pro", productId: "product-2", quantity: 2, total: "99.98", landingSource: "protein-pdp-b" }),
            productLine({ id: "met", productId: "product-1", quantity: 1, total: "49.99", landingSource: "metabolism-pdp-b" }),
          ]),
        ),
      ).toEqual({
        discountApplicationStrategy: DiscountApplicationStrategy.All,
        discounts: [discount("pro", "20.00", "Volume Discount"), discount("met", "10.00", "Volume Discount")],
      });
      // 3 Protein + 1 Metabolism: Protein is already at 20%, only Metabolism moves.
      expect(
        run(
          input([
            productLine({ id: "pro", productId: "product-2", quantity: 3, total: "149.97", landingSource: "protein-pdp-b" }),
            productLine({ id: "met", productId: "product-1", quantity: 1, total: "49.99", landingSource: "metabolism-pdp-b" }),
          ]),
        ),
      ).toEqual({
        discountApplicationStrategy: DiscountApplicationStrategy.All,
        discounts: [discount("met", "10.00", "Volume Discount")],
      });
    });

    it("PDP B: a single product keeps getting nothing here, and untagged lines do not count", () => {
      expect(
        run(input([productLine({ id: "pro", productId: "product-2", quantity: 2, total: "99.98", landingSource: "protein-pdp-b" })])),
      ).toEqual(EMPTY_DISCOUNT);
      expect(
        run(
          input([
            productLine({ id: "met", productId: "product-1", quantity: 1, total: "49.99", landingSource: "metabolism-pdp-b" }),
            productLine({ id: "edu", productId: "product-2", quantity: 1, total: "49.99", landingSource: "protein-edu-lp-b" }),
            productLine({ id: "plain", productId: "product-3", quantity: 1, total: "10.00", tiers: null }),
          ]),
        ),
      ).toEqual(EMPTY_DISCOUNT);
    });

    it("PDP B: new tags count with old ones: energy + protein 1 + 1 gets 15% each", () => {
      expect(
        run(
          input([
            productLine({ id: "ene", productId: "product-1", quantity: 1, total: "49.99", landingSource: "energy-pdp-b" }),
            productLine({ id: "pro", productId: "product-2", quantity: 1, total: "49.99", landingSource: "protein-pdp-b" }),
          ]),
        ),
      ).toEqual({
        discountApplicationStrategy: DiscountApplicationStrategy.All,
        discounts: [discount("ene", "7.50", "Volume Discount"), discount("pro", "7.50", "Volume Discount")],
      });
    });

    it("PDP B: a single new-tag line at 2 units gets no discount here", () => {
      expect(
        run(input([productLine({ id: "acv", productId: "product-1", quantity: 2, total: "99.98", landingSource: "acv-pdp-b" })])),
      ).toEqual(EMPTY_DISCOUNT);
    });

    it("PDP B: 1 subscription + 1 one-time of the same product gets 15% each", () => {
      expect(
        run(
          input([
            productLine({ id: "sub", productId: "product-1", quantity: 1, total: "49.99", landingSource: "energy-pdp-b", subscription: true }),
            productLine({ id: "once", productId: "product-1", quantity: 1, total: "49.99", landingSource: "energy-pdp-b" }),
          ]),
        ),
      ).toEqual({
        discountApplicationStrategy: DiscountApplicationStrategy.All,
        discounts: [discount("sub", "7.50", "Volume Discount"), discount("once", "7.50", "Volume Discount")],
      });
    });

    it("PDP B: 2 subscription + 1 one-time of the same product gets 20% on all three units", () => {
      expect(
        run(
          input([
            productLine({ id: "sub", productId: "product-1", quantity: 2, total: "99.98", landingSource: "energy-pdp-b", subscription: true }),
            productLine({ id: "once", productId: "product-1", quantity: 1, total: "49.99", landingSource: "energy-pdp-b" }),
          ]),
        ),
      ).toEqual({
        discountApplicationStrategy: DiscountApplicationStrategy.All,
        discounts: [discount("sub", "20.00", "Volume Discount"), discount("once", "10.00", "Volume Discount")],
      });
    });

    it("PDP B: 2 one-time units of the same product get nothing here", () => {
      expect(
        run(
          input([
            productLine({ id: "a", productId: "product-1", quantity: 1, total: "49.99", landingSource: "energy-pdp-b" }),
            productLine({ id: "b", productId: "product-1", quantity: 1, total: "49.99", landingSource: "energy-pdp-b" }),
          ]),
        ),
      ).toEqual(EMPTY_DISCOUNT);
    });

    it("PDP B: 1 subscription of A + 1 one-time of B gets 15% each", () => {
      expect(
        run(
          input([
            productLine({ id: "ene", productId: "product-1", quantity: 1, total: "49.99", landingSource: "energy-pdp-b", subscription: true }),
            productLine({ id: "pro", productId: "product-2", quantity: 1, total: "49.99", landingSource: "protein-pdp-b" }),
          ]),
        ),
      ).toEqual({
        discountApplicationStrategy: DiscountApplicationStrategy.All,
        discounts: [discount("ene", "7.50", "Volume Discount"), discount("pro", "7.50", "Volume Discount")],
      });
    });

    it("applies volume tiers while ignoring Nektar GLP-1 lines of the same product", () => {
      expect(
        run(
          input([
            productLine({
              id: "nektar-line",
              productId: "product-1",
              total: "50.00",
              nektarGlp1: "true",
            }),
            productLine({
              id: "pdp-line-1",
              productId: "product-1",
              total: "10.00",
            }),
            productLine({
              id: "pdp-line-2",
              productId: "product-1",
              total: "20.00",
            }),
          ]),
        ),
      ).toEqual({
        discountApplicationStrategy: DiscountApplicationStrategy.All,
        discounts: [
          discount("pdp-line-1", "1.50", "2+ for 15% off"),
          discount("pdp-line-2", "3.00", "2+ for 15% off"),
        ],
      });
    });

    it("does NOT exclude Product Quiz bundle lines when the store has no excludeQuizBundleLines config (quiz doesn't exist there)", () => {
      expect(
        run(
          input([
            productLine({
              id: "quiz-line-1",
              productId: "product-1",
              total: "10.00",
              quizBundleId: "tq-123",
            }),
            productLine({
              id: "quiz-line-2",
              productId: "product-1",
              total: "20.00",
              quizBundleId: "tq-123",
            }),
          ]),
          // no config at all — the default for every store that never opted in
        ),
      ).toEqual({
        discountApplicationStrategy: DiscountApplicationStrategy.All,
        discounts: [
          discount("quiz-line-1", "1.50", "2+ for 15% off"),
          discount("quiz-line-2", "3.00", "2+ for 15% off"),
        ],
      });
    });

    it("does not count Product Quiz bundle lines when excludeQuizBundleLines is enabled for this store", () => {
      expect(
        run(
          input(
            [
              productLine({
                id: "quiz-line-1",
                productId: "product-1",
                total: "10.00",
                quizBundleId: "tq-123",
              }),
              productLine({
                id: "quiz-line-2",
                productId: "product-1",
                total: "20.00",
                quizBundleId: "tq-123",
              }),
            ],
            { excludeQuizBundleLines: true },
          ),
        ),
      ).toEqual(EMPTY_DISCOUNT);
    });

    it("applies volume tiers to non-quiz lines while ignoring Product Quiz lines of the same product in the same cart, when enabled", () => {
      expect(
        run(
          input(
            [
              productLine({
                id: "quiz-line-1",
                productId: "product-1",
                total: "10.00",
                quizBundleId: "tq-123",
              }),
              productLine({
                id: "quiz-line-2",
                productId: "product-1",
                total: "10.00",
                quizBundleId: "tq-123",
              }),
              productLine({
                id: "pdp-line-1",
                productId: "product-1",
                total: "10.00",
              }),
              productLine({
                id: "pdp-line-2",
                productId: "product-1",
                total: "10.00",
              }),
            ],
            { excludeQuizBundleLines: true },
          ),
        ),
      ).toEqual({
        discountApplicationStrategy: DiscountApplicationStrategy.All,
        discounts: [
          discount("pdp-line-1", "1.50", "2+ for 15% off"),
          discount("pdp-line-2", "1.50", "2+ for 15% off"),
        ],
      });
    });

    it("ignores an invalid config metafield and falls back to not excluding quiz lines", () => {
      expect(
        run(
          input(
            [
              productLine({
                id: "quiz-line-1",
                productId: "product-1",
                total: "10.00",
                quizBundleId: "tq-123",
              }),
              productLine({
                id: "quiz-line-2",
                productId: "product-1",
                total: "10.00",
                quizBundleId: "tq-123",
              }),
            ],
            "{not valid json" as unknown as Record<string, unknown>,
          ),
        ),
      ).toEqual({
        discountApplicationStrategy: DiscountApplicationStrategy.All,
        discounts: [
          discount("quiz-line-1", "1.50", "2+ for 15% off"),
          discount("quiz-line-2", "1.50", "2+ for 15% off"),
        ],
      });
    });

    it("skips non ProductVariant merchandise", () => {
      expect(
        run(
          input([
            productLine({
              id: "line-1",
              productId: "product-1",
              total: "10.00",
            }),
            customProductLine("line-2"),
          ]),
        ),
      ).toEqual(EMPTY_DISCOUNT);
    });

    it("ignores invalid JSON tier config", () => {
      expect(
        run(
          input([
            productLine({
              id: "line-1",
              productId: "product-1",
              total: "10.00",
              tiers: "{not valid json",
            }),
            productLine({
              id: "line-2",
              productId: "product-1",
              total: "10.00",
            }),
          ]),
        ),
      ).toEqual(EMPTY_DISCOUNT);
    });

    it("filters malformed tiers and only uses valid tier objects", () => {
      const mixedTiers = [
        null,
        { qty: "2", percent: 15, discount_label: "bad qty" },
        { qty: 2, percent: "15", discount_label: "bad percent" },
        { qty: 2, percent: -15, discount_label: "bad negative percent" },
        { qty: 2, percent: 15, discount_label: "2+ for 15% off" },
      ];

      expect(
        run(
          input([
            productLine({
              id: "line-1",
              productId: "product-1",
              total: "10.00",
              tiers: mixedTiers,
            }),
            productLine({
              id: "line-2",
              productId: "product-1",
              total: "10.00",
              tiers: mixedTiers,
            }),
          ]),
        ),
      ).toEqual({
        discountApplicationStrategy: DiscountApplicationStrategy.All,
        discounts: [
          discount("line-1", "1.50", "2+ for 15% off"),
          discount("line-2", "1.50", "2+ for 15% off"),
        ],
      });
    });

    it("skips lines with zero, negative, or non-numeric totals", () => {
      expect(
        run(
          input([
            productLine({
              id: "line-1",
              productId: "product-1",
              total: "0.00",
            }),
            productLine({
              id: "line-2",
              productId: "product-1",
              total: "-1.00",
            }),
            productLine({
              id: "line-3",
              productId: "product-1",
              total: "not-a-number",
            }),
            productLine({
              id: "line-4",
              productId: "product-1",
              total: "10.00",
            }),
          ]),
        ),
      ).toEqual(EMPTY_DISCOUNT);
    });
  });

  describe("discount allocation", () => {
    it("allocates discount proportionally by line total", () => {
      expect(
        run(
          input([
            productLine({
              id: "line-1",
              productId: "product-1",
              total: "25.00",
            }),
            productLine({
              id: "line-2",
              productId: "product-1",
              total: "75.00",
            }),
          ]),
        ),
      ).toEqual({
        discountApplicationStrategy: DiscountApplicationStrategy.All,
        discounts: [
          discount("line-1", "3.75", "2+ for 15% off"),
          discount("line-2", "11.25", "2+ for 15% off"),
        ],
      });
    });

    it("keeps rounding remainder on the last eligible line so the total discount is exact", () => {
      const result = run(
        input([
          productLine({
            id: "line-1",
            productId: "product-1",
            total: "0.01",
          }),
          productLine({
            id: "line-2",
            productId: "product-1",
            total: "0.01",
          }),
          productLine({
            id: "line-3",
            productId: "product-1",
            total: "0.01",
          }),
        ]),
      );

      expect(result).toEqual({
        discountApplicationStrategy: DiscountApplicationStrategy.All,
        discounts: [
          discount("line-1", "0.00", "3+ for 20% off"),
          discount("line-2", "0.00", "3+ for 20% off"),
          discount("line-3", "0.01", "3+ for 20% off"),
        ],
      });

      const appliedTotal = result.discounts.reduce((sum, current) => {
        const amount = current.value.fixedAmount?.amount;
        return sum + Number(amount ?? 0);
      }, 0);

      expect(appliedTotal).toBeCloseTo(0.01);
    });

    it("uses a fallback message when the selected tier has no label", () => {
      const tiersWithoutLabel = [
        { qty: 2, percent: 15 },
      ] satisfies TierConfig[];

      expect(
        run(
          input([
            productLine({
              id: "line-1",
              productId: "product-1",
              total: "10.00",
              tiers: tiersWithoutLabel,
            }),
            productLine({
              id: "line-2",
              productId: "product-1",
              total: "10.00",
              tiers: tiersWithoutLabel,
            }),
          ]),
        ),
      ).toEqual({
        discountApplicationStrategy: DiscountApplicationStrategy.All,
        discounts: [
          discount("line-1", "1.50", "15% off"),
          discount("line-2", "1.50", "15% off"),
        ],
      });
    });
  });
});
