import type { Category } from "@shared/discovery";

type WorkInput = {
  title: string;
  description: string;
  location: string;
  employment?: string;
  worldwide?: boolean;
};

export function classifyWork(input: WorkInput): {
  category: Category;
  reason: string;
} {
  const text = [
    input.title,
    input.description,
    input.location,
    input.employment ?? "",
  ]
    .join(" ")
    .toLowerCase();
  const review = {
    category: "review",
    reason: "Нужно уточнить территорию и условия работы.",
  } as const;
  const restricted =
    /\b(remote (?:only )?(?:within|from|in) (?:the )?(?:eu|us|uk|europe|united states|canada)|eu nationality|must be (?:a )?(?:citizen|resident)|remote\s*[-–,(/]?\s*(us\b|usa\b|united states|europe\b|uk\b|canada\b)|(?:us|uk|europe|canada)[ -]only|only (?:in|within|from)\b|must (?:be based|reside|live|have (?:the )?right to work)|(?:existing|valid) (?:us |uk )?work (?:authorization|permit)|no (?:visa )?sponsorship|(?:us|uk) work authorization)\b|только (?:в|из|на территории)/i;
  if (restricted.test(text)) return review;
  const contract =
    /\b(b2b|freelanc(?:e|er|ing)|contractor|independent contract(?:or|ing)|contract (?:role|position|employment)|fixed.term contract)\b|договор гпх|фриланс/i;
  if (
    (contract.test(
      text.replace(
        /b2b (?:saas|product|platform|software|customer|business|company|market|sales|solution|segment|experience|startup|app)/gi,
        "",
      ),
    ) ||
      /^(?:contract|freelance)$/i.test(input.employment || "")) &&
    !/no contractors|not (?:a )?contract|no freelance/i.test(text)
  )
    return { category: "contract", reason: "Указан контрактный формат." };
  const visa =
    /\b(?:visa sponsorship (?:is )?(?:available|provided|offered)|visa (?:and|&) relocation (?:support|assistance)|relocation (?:and|&) visa (?:support|assistance|sponsorship)|visa assistance|support with (?:your )?(?:work )?visa|(?:provide|offer|providing|offering) (?:visa sponsorship|visa support|work permit support)|(?:we|company) sponsor (?:work )?visas|work permit (?:assistance|support) (?:available|provided))\b/i;
  const negative =
    /\b(?:no|without|cannot|can't|unable to|do not|does not|not provide|not offer)\b[^.!?\n]{0,55}\b(?:visa|sponsor|work permit)/i;
  if (
    visa.test(text) &&
    !negative.test(text) &&
    !/sponsorship (?:is )?(?:not|unavailable)|visa (?:assistance|support) (?:is )?not/i.test(
      text,
    )
  )
    return {
      category: "visa",
      reason: "Указана помощь с визой или разрешением на работу.",
    };
  if (
    input.worldwide === true ||
    /\b(?:remote worldwide|worldwide remote|work from anywhere in the world|work remotely from anywhere)\b/i.test(
      text,
    )
  ) {
    return {
      category: "worldwide",
      reason:
        "Источник указывает работу по всему миру. Проверьте ограничения для РФ.",
    };
  }
  return review;
}
