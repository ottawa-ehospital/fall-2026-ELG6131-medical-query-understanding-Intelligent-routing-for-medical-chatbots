import "./forms.css";

// Renders a Form template's layout. Knows field and block types, not forms.

function Quote({ quote }) {
  if (!quote) return null;
  return (
    <span className="of-quote">
      Heard:
      {quote.split("\n").map((sentence, i) => (
        <span key={i} style={{ display: "block" }}>
          “{sentence}”
        </span>
      ))}
    </span>
  );
}

function Field({ name, flex, form }) {
  const field = form.template.fields[name];
  const isDestination = field.type === "destination";
  const value = isDestination ? form.destinationId : form.values[name] ?? "";
  const quote = form.quotes[name];
  const flagged = form.flags.includes(name);
  const disabled = form.readOnly || field.readOnly;
  const set = (next) => (isDestination ? form.onDestination(next) : form.onChange(name, next));
  const className = `of-field of-${field.type}${flagged ? " of-flagged" : ""}`;
  // `hideLabel` keeps the label for screen readers where the page already shows it.
  const label = field.hideLabel ? null : (
    <>
      {field.required && <span className="of-star">* </span>}
      {field.label}
    </>
  );
  const hint = form.hints[name];
  const footer = (
    <>
      <Quote quote={quote} />
      {hint && <span className="of-hint">{hint}</span>}
      {flagged && <span className="of-error">Required — needs attention</span>}
    </>
  );

  if (field.type === "checkbox") {
    return (
      <div className={className} style={{ flex }}>
        <label className="of-option">
          <input type="checkbox" checked={value === "yes"} disabled={disabled} onChange={(e) => set(e.target.checked ? "yes" : "")} />
          <span>{label}</span>
        </label>
        {footer}
      </div>
    );
  }

  // "radio" always keeps one option once picked; "choice" can be unticked.
  if (field.type === "radio" || field.type === "choice") {
    const isRadio = field.type === "radio";
    return (
      <fieldset className={className} style={{ flex }}>
        {field.label && <legend className={field.hideLabel ? "of-hidden" : undefined}>{label || field.label}</legend>}
        {field.options.map((o) => (
          <label key={o.value} className="of-option">
            <input
              type={isRadio ? "radio" : "checkbox"}
              name={`${form.id}-${name}`}
              checked={value === o.value}
              disabled={disabled}
              onChange={(e) => set(e.target.checked ? o.value : "")}
            />
            <span>{o.label}</span>
          </label>
        ))}
        {footer}
      </fieldset>
    );
  }

  const suggestions = form.suggestions[field.suggestionsFrom];
  const listId = suggestions?.length ? `${form.id}-${name}-list` : undefined;
  const common = {
    value,
    disabled,
    "aria-label": field.hideLabel ? field.label : undefined,
    placeholder: field.placeholder,
    onChange: (e) => set(e.target.value),
  };

  let control;
  if (field.type === "textarea") {
    control = <textarea rows={field.rows || 2} {...common} />;
  } else if (field.type === "select" || isDestination) {
    const choices = isDestination ? form.destinations.map((d) => ({ value: String(d.id), label: d.name })) : field.options;
    control = (
      <select {...common} value={String(value)} onChange={(e) => set(isDestination ? form.destinationIdFor(e.target.value) : e.target.value)}>
        <option value="">{field.placeholder || ""}</option>
        {choices.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    );
  } else {
    control = <input type={field.type} list={listId} {...common} />;
  }

  return (
    <div className={className} style={{ flex }}>
      <label>
        {label && <span className="of-label">{label}</span>}
        {control}
      </label>
      {/* Boxes do not grow when printed, so print the text itself. */}
      {(field.type === "textarea" || field.type === "text") && <div className="of-print-value">{value}</div>}
      {listId && (
        <datalist id={listId}>
          {suggestions.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      )}
      {footer}
    </div>
  );
}

function Block({ block, form }) {
  if (block.heading) return <h3 className="of-heading">{block.heading}</h3>;
  if (block.band) return <h4 className="of-band">{block.band}</h4>;
  if (block.note) return <p className="of-note">{block.note}</p>;
  if (block.divider) return <hr className="of-divider" />;
  if (block.title) {
    return (
      <div className="of-title">
        <h2>{block.title}</h2>
        <div>{block.subtitle}</div>
      </div>
    );
  }
  if (block.panel) {
    return (
      <div className="of-subpanel">
        <div className="of-subpanel-title">{block.panel}</div>
        <Blocks blocks={block.blocks} form={form} />
      </div>
    );
  }
  if (block.columns) {
    return (
      <div className="of-columns">
        {block.columns.map((column, i) => (
          <div key={i} className={column.panel ? "of-column of-panel" : "of-column"} style={{ flex: column.flex || 1 }}>
            <Blocks blocks={column.blocks} form={form} />
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="of-row">
      {block.row.map((entry) => {
        const { name, flex = 1 } = typeof entry === "string" ? { name: entry } : entry;
        return <Field key={name} name={name} flex={flex} form={form} />;
      })}
    </div>
  );
}

function Blocks({ blocks, form }) {
  return blocks.map((block, i) => <Block key={i} block={block} form={form} />);
}

export default function FormPaper({
  id,
  template,
  values,
  quotes,
  hints = {},
  flags = [],
  readOnly = false,
  destinations = [],
  destinationId = "",
  destinationName = "",
  onDestination,
  onChange,
  suggestions = {},
}) {
  // A sent order only knows the destination it went to.
  const choices = readOnly ? [{ id: destinationId, name: destinationName }] : destinations;
  const form = {
    id,
    template,
    values,
    quotes,
    hints,
    flags,
    readOnly,
    destinations: choices,
    destinationId,
    // <select> values are strings; destination ids may be numbers.
    destinationIdFor: (selected) => choices.find((d) => String(d.id) === selected)?.id ?? "",
    onDestination,
    onChange,
    suggestions,
  };
  return (
    <div className="order-paper" style={{ maxWidth: template.maxWidth }}>
      {template.title && <h2 className="of-form-title">{template.title}</h2>}
      {flags.includes("orderables") && <p className="of-error">{template.requiresOneOrderable}</p>}
      <Blocks blocks={template.layout} form={form} />
    </div>
  );
}
