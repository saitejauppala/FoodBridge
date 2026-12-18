import { useState } from "react";
import { Alert, Button } from "@mui/material";
import { useNavigate } from "react-router-dom";
import { Issue, type S } from "./api";
import {
  allergens,
  amount,
  categories,
  donationTemplate,
  label,
  qty,
} from "./format";
import {
  Confirm,
  Field,
  Heading,
  Load,
  Note,
  Select,
  useData,
  useDesk,
  useTask,
} from "./ui";

type Template = S["DonationTemplate"];

export default function Templates() {
  const { api } = useDesk();
  const navigate = useNavigate();
  const list = useData("donation-templates", (signal) => api.templates(signal), true);
  const [query, search] = useState("");
  const [editing, edit] = useState<Template | null | undefined>();
  const [deleting, remove] = useState<Template>();
  const task = useTask();
  const visible = (list.value || []).filter((item) =>
    (item.templateName + " " + item.name + " " + item.description)
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );

  if (!list.value) return <Load {...list} />;

  return (
    <>
      <Heading
        title="Donation templates"
        sub="Save recurring food details, then review and reuse them as a new draft."
      />
      <div className="templateTools">
        <Field
          title="Search templates"
          type="search"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <Button variant="contained" onClick={() => edit(null)}>
          Create template
        </Button>
      </div>
      {editing !== undefined && (
        <TemplateEditor
          key={editing?.id || "new"}
          template={editing || undefined}
          cancel={() => edit(undefined)}
          saved={async () => {
            edit(undefined);
            await list.reload();
          }}
        />
      )}
      {!list.value.length ? (
        <section className="paper stack empty">
          <h2>No templates yet</h2>
          <p>Save recurring food details here to start a reviewed draft faster.</p>
        </section>
      ) : !visible.length ? (
        <section className="paper stack empty">
          <h2>No matching templates</h2>
          <Button onClick={() => search("")}>Clear search</Button>
        </section>
      ) : (
        <section className="templateGrid" aria-label="Saved donation templates">
          {visible.map((item) => (
            <article className="paper stack" key={item.id}>
              <div>
                <h2>{item.templateName}</h2>
                <p>{item.description}</p>
              </div>
              <dl className="templateDetails">
                <div>
                  <dt>Food</dt>
                  <dd>{item.name}</dd>
                </div>
                <div>
                  <dt>Category and default quantity</dt>
                  <dd>
                    {label(item.category)} · {qty(item.quantity, item.unit)}
                  </dd>
                </div>
                <div>
                  <dt>Area</dt>
                  <dd>{item.area}</dd>
                </div>
                <div>
                  <dt>Storage</dt>
                  <dd>{item.storage}</dd>
                </div>
                <div>
                  <dt>Declared allergens</dt>
                  <dd>{item.allergens.map(label).join(", ")}</dd>
                </div>
              </dl>
              <div className="actions">
                <Button
                  variant="contained"
                  onClick={() => navigate("/donor/new", { state: { template: item } })}
                >
                  Use template
                </Button>
                <Button variant="outlined" onClick={() => edit(item)}>
                  Edit
                </Button>
                <Button color="error" onClick={() => remove(item)}>
                  Delete
                </Button>
              </div>
            </article>
          ))}
        </section>
      )}
      {deleting && (
        <Confirm
          title={"Delete " + deleting.templateName + "?"}
          close={() => {
            remove(undefined);
            task.clear();
          }}
          busy={task.busy}
          danger
          verb="Delete template"
          submit={(e) => {
            e.preventDefault();
            void task.run(async () => {
              await api.deleteTemplate(deleting.id);
              remove(undefined);
              await list.reload();
            })();
          }}
        >
          <p>This only deletes the saved template. Existing listings are unchanged.</p>
          {task.feedback}
        </Confirm>
      )}
    </>
  );
}

function TemplateEditor({
  template,
  cancel,
  saved,
}: {
  template?: Template;
  cancel: () => void;
  saved: () => Promise<void>;
}) {
  const { api, user } = useDesk();
  const [unit, setUnit] = useState<S["Unit"]>(template?.unit || "KG");
  const [mode, choose] = useState(
    template
      ? ["UNKNOWN", "NONE_DECLARED"].includes(template.allergens[0])
        ? template.allergens[0]
        : "SPECIFIC"
      : "",
  );
  const task = useTask();

  return (
    <form
      className="paper stack editor"
      onSubmit={(e) => {
        const form = e.currentTarget;
        void task.run(async () => {
          const fd = new FormData(form);
          const values = Object.fromEntries(fd) as Record<string, string>;
          const declared =
            mode === "SPECIFIC"
              ? fd.getAll("specific").map(String)
              : mode
                ? [mode]
                : [];
          if (!declared.length)
            throw new Issue("Select at least one allergen declaration.", "specific");
          const input = donationTemplate(
            values,
            amount(values.quantity, unit),
            unit,
            declared,
          );
          if (template) await api.updateTemplate(template.id, input);
          else await api.createTemplate(input);
          await saved();
        })(e);
      }}
    >
      <Heading
        title={template ? "Edit template" : "Create template"}
        sub="Preparation dates, best-before dates and pickup deadlines are never saved."
      />
      <div className="pair">
        <Field
          title="Template name"
          name="templateName"
          required
          maxLength={120}
          defaultValue={template?.templateName}
        />
        <Field
          title="Food name"
          name="name"
          required
          maxLength={120}
          defaultValue={template?.name}
        />
      </div>
      <Note
        title="Description"
        name="description"
        maxLength={500}
        defaultValue={template?.description}
      />
      <div className="pair">
        <Select
          title="Category"
          name="category"
          options={categories}
          empty="Choose category"
          required
          defaultValue={template?.category}
        />
        <div className="pair">
          <Field
            title="Default quantity"
            name="quantity"
            required
            inputMode="decimal"
            defaultValue={template?.quantity}
          />
          <Select
            title="Unit"
            name="unit"
            options={["KG", "PIECE"]}
            value={unit}
            onChange={(e) => setUnit(e.target.value as S["Unit"])}
          />
        </div>
      </div>
      <Note
        title="Storage and handling information"
        name="storage"
        defaultValue={template?.storage}
      />
      <fieldset>
        <legend>Allergen declaration</legend>
        {["SPECIFIC", "NONE_DECLARED", "UNKNOWN"].map((value) => (
          <label key={value} className="check">
            <input
              type="radio"
              required
              name="allergens"
              checked={mode === value}
              onChange={() => choose(value)}
            />
            {value === "SPECIFIC" ? "Declare specific allergens" : label(value)}
          </label>
        ))}
        <div hidden={mode !== "SPECIFIC"}>
          <div className="checks">
            {[...allergens, "OTHER"].map((value) => (
              <label className="check" key={value}>
                <input
                  type="checkbox"
                  name="specific"
                  value={value}
                  defaultChecked={template?.allergens.some((allergen) => allergen === value)}
                />
                {label(value)}
              </label>
            ))}
          </div>
        </div>
      </fieldset>
      <div className="pair">
        <Field
          title="Area"
          name="area"
          required
          maxLength={80}
          defaultValue={template?.area || user?.organization?.area}
        />
        <Field
          title="Exact pickup address"
          name="address"
          required
          minLength={5}
          maxLength={300}
          defaultValue={template?.address}
        />
      </div>
      <Alert severity="info">
        Description is for your template reference. When you use this template,
        the existing listing form will ask for fresh dates and save a normal
        unpublished draft.
      </Alert>
      {task.feedback}
      <div className="actions">
        <Button type="submit" variant="contained" disabled={task.busy}>
          {template ? "Save changes" : "Save template"}
        </Button>
        <Button type="button" onClick={cancel} disabled={task.busy}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
