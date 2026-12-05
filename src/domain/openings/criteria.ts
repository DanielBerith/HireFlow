import { BusinessRuleError } from "../common/errors.js";
import { Guard } from "../common/guard.js";

/** Something every scorecard of an opening scores, with its share in the weighted score. */
export interface Criterion {
  name: string;
  weight: number;
}

export const Criteria = {
  Max: 10,
  NameMaxLength: 60,
  MaxWeight: 100,
};

export function checkedCriteria(criteria: readonly Criterion[]): Criterion[] {
  if (criteria.length === 0 || criteria.length > Criteria.Max) {
    throw new BusinessRuleError("invalid_criteria", `An opening has 1 to ${Criteria.Max} criteria.`);
  }
  const checked = criteria.map(({ name, weight }) => ({
    name: Guard.text(name, "Criterion name", Criteria.NameMaxLength),
    weight: Guard.range(weight, "Weight", 1, Criteria.MaxWeight),
  }));
  const names = new Set<string>();
  for (const { name, weight } of checked) {
    if (!Number.isInteger(weight)) {
      throw new BusinessRuleError("invalid_weight", `The weight of ${name} must be a whole number.`);
    }
    if (names.has(name.toLowerCase())) {
      throw new BusinessRuleError("duplicate_criterion", `Criterion ${name} appears twice.`);
    }
    names.add(name.toLowerCase());
  }
  return checked;
}
