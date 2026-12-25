export interface TemplateContactInput {
  name: string;
  email: string;
  optedOut: boolean;
  attributes?: Map<string, string> | Record<string, string | undefined>;
}

export type TemplateRenderResult =
  | {
      ok: true;
      renderedMessage: string;
    }
  | {
      ok: false;
      missingVariables: string[];
      reason: string;
    };

export type ContactEligibilityResult =
  | {
      eligible: true;
      renderedMessage: string;
    }
  | {
      eligible: false;
      reason: string;
      missingVariables?: string[];
    };

const TEMPLATE_VARIABLE_REGEX = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;

export function extractTemplateVariables(template: string): string[] {
  const vars = new Set<string>();
  const regex = new RegExp(TEMPLATE_VARIABLE_REGEX.source, 'g');

  let match: RegExpExecArray | null = regex.exec(template);
  while (match !== null) {
    if (match[1]) {
      vars.add(match[1]);
    }
    match = regex.exec(template);
  }

  return Array.from(vars);
}

export function buildContactTemplateVariables(
  contact: Pick<TemplateContactInput, 'name' | 'email' | 'attributes'>,
): Record<string, string> {
  const variables: Record<string, string> = {};

  if (contact.attributes instanceof Map) {
    for (const [key, value] of contact.attributes.entries()) {
      if (typeof value === 'string') {
        variables[key] = value;
      }
    }
  } else if (contact.attributes && typeof contact.attributes === 'object') {
    for (const [key, value] of Object.entries(contact.attributes)) {
      if (typeof value === 'string') {
        variables[key] = value;
      }
    }
  }

  // Canonical contact fields always take precedence if present
  variables.name = contact.name;
  variables.email = contact.email;

  return variables;
}

export function renderMessageTemplate(
  template: string,
  variables: Record<string, string | undefined>,
): TemplateRenderResult {
  const missingSet = new Set<string>();
  const regex = new RegExp(TEMPLATE_VARIABLE_REGEX.source, 'g');

  const renderedMessage = template.replace(
    regex,
    (_fullMatch: string, key: string) => {
      const value = variables[key];
      if (typeof value !== 'string' || value.trim().length === 0) {
        missingSet.add(key);
        return '';
      }
      return value;
    },
  );

  if (missingSet.size > 0) {
    const missingVariables = Array.from(missingSet);
    return {
      ok: false,
      missingVariables,
      reason: `Missing template variable(s): ${missingVariables.join(', ')}`,
    };
  }

  return {
    ok: true,
    renderedMessage,
  };
}

/**
 * Evaluates whether a contact can receive a campaign message.
 * Safe to run both at campaign launch time and inside the worker right before sending.
 */
export function evaluateContactEligibility(
  contact: TemplateContactInput,
  messageTemplate: string,
): ContactEligibilityResult {
  if (contact.optedOut) {
    return {
      eligible: false,
      reason: 'Contact opted out',
    };
  }

  const variables = buildContactTemplateVariables(contact);
  const renderResult = renderMessageTemplate(messageTemplate, variables);

  if (!renderResult.ok) {
    return {
      eligible: false,
      reason: renderResult.reason,
      missingVariables: renderResult.missingVariables,
    };
  }

  return {
    eligible: true,
    renderedMessage: renderResult.renderedMessage,
  };
}
