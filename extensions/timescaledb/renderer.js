// UI half of the TimescaleDB extension: the tile, form and icon of a
// TimescaleDB connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.timescaledb',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'timescaledb',
      displayName: 'TimescaleDB',
      aliases: ['timescale', 'tigerdata'],
      capabilities: { dbt: true },
      sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
      lineageDialect: 'postgres',
    };

    // The Timescale mark, as packaged by Simple Icons (CC0).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPlRpbWVzY2FsZTwvdGl0bGU+PHBhdGggZmlsbD0iI0ZEQjUxNSIgZD0iTTUuNTM3Ljc2M2MtMS4xNjcuNy0yLjIxIDEuNTgyLTMuMDggMi42MUwzLjc5IDQuODM2YTEwLjQyMiAxMC40MjIgMCAwMTMuNjI3LTIuODgxem0xMy4wMjguMDg1bC0xLjk5MSAxLjEyYTEwLjM4MSAxMC4zODEgMCAwMTMuNzYyIDMuMDdsMS4xOC0xLjY1NGExMi4zNzEgMTIuMzcxIDAgMDAtMi45NS0yLjUzNnptLTYuNTY0Ljc1MmE5Ljc4OCA5Ljc4OCAwIDAwLTQuMTMxLjkxbC41OSAxLjAxMWE4LjU0MiA4LjU0MiAwIDAxMy41NDEtLjc2MmMxLjI2MSAwIDIuNDU3LjI3NCAzLjUzNC43NmwuNTktMS4wMTJhOS44MSA5LjgxIDAgMDAtNC4xMjQtLjkwN3pNMTEuNCAzLjUzNWwtLjU1IDYuNjI2aC4wMDNsLS4wMDIuMDRjLjAwMy4xMTEuMDEzLjIxNi4wMzMuMzE4LjAxLjExMi4wNDMuMjI3LjA5Ny4zNDIuMTE0LjI4OS4yOTguNTA1LjUxNi42MDcuMDUuMDQuMTA1LjA3NS4xNTguMTExYS45OC45OCAwIDAxLjAzMy4wMnYuMDA0bDYuNjggMy41OTYuMzQ4LS40NzYtNi4wNTgtNC42Yy0uMDA3IDAtLjAxLS4wMDUtLjAxNC0uMDA4TDEyIDMuNTM1em0xLjQyMy4wNTJjLjE5LjIzNC4zNjEuNTIzLjUwMi44NTUgMy4xNTUuNjA0IDUuNTQgMy4zMjUgNS41NCA2LjU5NiAwIC44NzctLjE3NiAxLjcxMi0uNDg0IDIuNDhhMy43IDMuNyAwIDAxLjUyLjc2IDcuMzE0IDcuMzE0IDAgMDAuNzU0LTMuMjRjMC0zLjg2OC0yLjk5LTcuMDUtNi44MzItNy40NXptLTIuMjg0LjA5NWMtMy41MjcuNjY3LTYuMTkgMy43MDgtNi4xOSA3LjM1NiAwIDIuNTg0IDEuMzM1IDQuODYzIDMuMzY3IDYuMjFhOS44NCA5Ljg0IDAgMDEuMjk1LS43NDNjLTEuNzQtMS4yMTktMi44NzQtMy4yMTQtMi44NzQtNS40NjcgMC0zLjA1NCAyLjA4Mi01LjYzMiA0LjkzMi02LjQ1LjEyOC0uMzUxLjI4OS0uNjU2LjQ3LS45MDZ6bTkuMTUgMS42NzVsLS44MDEuODkzYTguMTAxIDguMTAxIDAgMDExLjU1MSA0Ljc3N2MwIDIuOTE2LTEuNTQyIDUuNDgxLTMuODcyIDYuOTUyLjEwNC4zODguMTg4Ljc5Mi4yNTEgMS4yMDkgMi44Ny0xLjYzMiA0LjgwMi00LjY3NyA0LjgwMi04LjE2YTkuMjI0IDkuMjI0IDAgMDAtMS45My01LjY3em0tMTUuMzguMDA3YTkuMjUgOS4yNSAwIDAwLTEuOTMgNS42NjVjMCAzLjUwNyAxLjk1NCA2LjU2NyA0Ljg1OCA4LjE5LjA2My0uNDE4LjE0NC0uODIyLjI0OC0xLjIwNi0yLjM2LTEuNDY4LTMuOTIzLTQuMDQ1LTMuOTIzLTYuOTg0IDAtMS43NzcuNTczLTMuNDIyIDEuNTQ5LTQuNzcyem05LjMxNC4wNDNjLjA0NC4yMDMuMDguNDE2LjEwNy42NGE1LjMzMiA1LjMzMiAwIDAxMy4yMTMgMi45MTJsLjU3Ny0uMTQ4YTUuOTQyIDUuOTQyIDAgMDAtMy44OTctMy40MDR6bS0zLjgxNi4xODdhNS45MzkgNS45MzkgMCAwMC0zLjMxOSAzLjE5OGwuNTguMTQ4QTUuMzI0IDUuMzI0IDAgMDE5LjczIDYuMjU3Yy4wMTctLjIyNy4wNC0uNDUuMDc3LS42NjN6TTYuNzMzIDkuNjcybC0uNjIuNjMuMzE1LjYxNCAxLjcyNy42MTguOTQyLS42MTgtLjMxMi0uOTIzem0xMC42MTUgMGwtMi4wNDguMzIxLS4zMTUuOTIzLjk0Mi42MTggMS43My0uNjE4LjMxNS0uNjE0ek02LjEgMTEuODY5QTUuODI0IDUuODI0IDAgMDA4LjQyIDE1LjdjLjEtLjE3LjIwNC0uMzM1LjMxNS0uNDkzYTUuMjUyIDUuMjUyIDAgMDEtMi4wMzgtMy4zNHptMTEuMjA2IDBjLS4wMy4xOC0uMDcxLjM1NS0uMTE4LjUyOS4xNzQuMTM4LjMzOC4yNzIuNDkzLjQxLjA5Ny0uMzAyLjE3NC0uNjE3LjIyLS45NHptLTE1LjY3OS4yMTdMMCAxNC4xNThjLjk2NiAzLjY2MSAzLjYzOCA2LjY1IDcuMTMyIDguMTExYTkuMzk5IDkuMzk5IDAgMDEtLjA1LTEuMDMxYzAtLjM3NS4wMTctLjc0Ny4wNS0xLjExMS0zLjAyNC0xLjU2My01LjE2Ni00LjU0NC01LjUwNS04LjA0MXptMjAuNzA3LjA1NWMtLjM1MiAzLjQ1LTIuNDY0IDYuMzk0LTUuNDQxIDcuOTU3LjAzMy4zNzQuMDUuNzU1LjA1MyAxLjEzNiAwIC4zNzctLjAxNy43MS0uMDUgMS4wMDUgMy41MDYtMS40ODggNi4xNzUtNC41MjIgNy4xMDQtOC4yMjN6bS02LjU0NCAyLjYxN2E1LjMxIDUuMzEgMCAwMS0uNDg2LjQyYy4xMS4xNTguMjE4LjMyMi4zMTguNDkzLjI2NS0uMi41MTMtLjQyLjc0LS42NmExMC42MSAxMC42MSAwIDAxLS41NzItLjI1M3ptMS41MDIuNTU5YTYuOSA2LjkgMCAwMS0xLjI1IDEuMTU2Yy4xMDYuMjM2LjIwNy40ODUuMjk0Ljc0MWE3LjY2NyA3LjY2NyAwIDAwMS44NTctMS43NzIgMy41NTQgMy41NTQgMCAwMS0uOS0uMTI1em0tMi45ODguNjNsLTIuMzAzLjkxMy0yLjMwNy0uOTEtLjU4NyAxLjQzNSAyLjQ0OC45NDZjLS4xMzQuNDYtLjU2OC43OTgtMS4wOC43OTgtLjAzNCAwLS4wNy0uMDA0LS4xMDQtLjAwN2wtLjUuNjg2Yy4xODguMDYzLjM5LjA5Ni42LjA5Ni42MjEgMCAxLjE3LS4yODkgMS41Mi0uNzM4YTEuOTI0IDEuOTI0IDAgMDAyLjE4My42MmwtLjQ5LS42N2ExLjEyMiAxLjEyMiAwIDAxLTEuMjYtLjgwNWwyLjQ3LS45MjZ6bTEuMTU2IDQuNzc1Yy0xLjA5LjM3Ny0yLjI1Ni41OC0zLjQ3Ni41OC0xLjE3IDAtMi4yOS0uMTg2LTMuMzQtLjUzNC4yMzEuODguNTkgMS42NTQgMS4wNSAyLjI2Mi43NDMuMTM0IDEuNTA5LjIwNyAyLjI5NC4yMDcuODM1IDAgMS42NS0uMDgyIDIuNDM3LS4yMzYuNDUzLS42MS44MDctMS4zOSAxLjAzNS0yLjI4eiIvPjwvc3ZnPgo=';

    const SSL_OPTIONS = [
      { value: "disable", label: "disable (no TLS)" },
      { value: "require", label: "require (encrypted, certificate not checked)" },
      { value: "verify-ca", label: "verify-ca (certificate checked)" },
      { value: "verify-full", label: "verify-full (certificate and host name checked)" },
    ];

    const SERVER_FIELDS = [
      {"name": "host", "label": "Host", "required": true, "helperText": "Tiger Cloud: <service>.<project>.tsdb.cloud.timescale.com. Docker: localhost"},
      {"name": "port", "label": "Port", "helperText": "5432 by default (Tiger Cloud: the service port)"},
      {"name": "database", "label": "Database", "helperText": "tsdb on Tiger Cloud; postgres on a new server"},
      {"name": "username", "label": "User", "required": true, "helperText": "tsdbadmin on Tiger Cloud; postgres on a new server"},
      {"name": "password", "label": "Password", "type": "password", "helperText": "The user’s password"},
    ];

    const emptyConnection = (name) => ({
      ...{
            "type": "timescaledb",
            "host": "localhost",
            "port": 5432,
            "database": "postgres",
            "schema": "public",
            "username": "postgres",
            "password": "",
            "sslmode": "disable"
      },
      name: name || '',
    });

    // Puts the login and the env fields where Studio reads them before a dbt
    // or Rosetta command runs (its keystore: db-user-<name>,
    // db-password-<name>, db-<field>-<name>), the way Studio's own forms do
    // on save. An empty value is removed.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const name = conn.name;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text) await set(text, name);
        else if (remove) await remove(name);
      };
      await put(conn.username, secure.setDatabaseUsername, secure.deleteDatabaseUsername);
      await put(conn.password, secure.setDatabasePassword, secure.deleteDatabasePassword);
      if (secure.setConnectionField) {
        const fields = { dbname: conn.database, schema: conn.schema };
        for (const field of Object.keys(fields)) {
          const value = fields[field] == null ? '' : String(fields[field]);
          if (value) await secure.setConnectionField(field, value, name);
          else if (secure.deleteConnectionField) await secure.deleteConnectionField(field, name);
        }
      }
    };

    // What is saved: trimmed text, numbers as numbers, defaults filled in.
    const normalize = (form) => ({
      ...form,
      type: 'timescaledb',
      host: String(form.host || '').trim(),
      port: Number(form.port) || 5432,
      database: String(form.database || '').trim() || 'postgres',
      schema: String(form.schema || '').trim() || 'public',
      username: String(form.username || '').trim(),
      sslmode: form.sslmode || 'disable',
    });

    // Set by activate: how the form asks the main half for schemas.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const TimescaleDBForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === "timescaledb" ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [choices, setChoices] = React.useState([]);
      const [listing, setListing] = React.useState(false);
      const [isStoring, setIsStoring] = React.useState(false);

      // Studio's keystore, where dbt reads the login. Missing on Studio
      // builds without it.
      const secure = typeof studio.useSecureStorage === 'function' ? studio.useSecureStorage() : null;
      const { data: existing = [] } = studio.useGetConnections();
      const { validateName } = studio.useConnectionNameValidation(existing, connection && connection.id);
      const nameCheck = validateName(form.name);

      const done = (message) => ({
        onSuccess: () => navigate('/app/connections'),
        onError: (error) => setStatus({ severity: 'error', text: `${message}: ${(error && error.message) || error}` }),
      });
      const { mutate: create, isLoading: isCreating } = studio.useConfigureConnection(done('Could not save'));
      const { mutate: update, isLoading: isUpdating } = studio.useUpdateConnection(done('Could not update'));
      const { mutate: test, isLoading: isTesting } = studio.useTestConnection({
        onSuccess: (ok) =>
          setStatus(
            ok === true
              ? { severity: 'success', text: 'Connected.' }
              : { severity: 'error', text: "TimescaleDB did not answer." },
          ),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const set = (field) => (event) => {
        const { value } = event.target;
        setStatus(null);
        setForm((previous) => ({ ...previous, [field]: value }));
      };
      const toggle = (field) => (event) => {
        const { checked } = event.target;
        setStatus(null);
        setForm((previous) => {
          const next = { ...previous, [field]: checked };
          return next;
        });
      };

      const toSave = () => normalize(form);

      const save = async (event) => {
        if (event && event.preventDefault) event.preventDefault();
        if (!nameCheck.isValid) {
          setStatus({ severity: 'error', text: nameCheck.message });
          return;
        }
        const toStore = toSave();
        // Put the login where Studio reads it before a dbt or Rosetta
        // command, as Studio's own forms do on save.
        setIsStoring(true);
        try {
          await storeLogin(secure, toStore);
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not store the login for dbt: ${(error && error.message) || error}` });
          return;
        } finally {
          setIsStoring(false);
        }
        if (connection) update({ connection: { id: connection.id, connection: toStore } });
        else create({ connection: toStore });
      };

      // Asks the main half for the schemas.
      const listChoices = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke("timescaledb:list-schemas", toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list schemas: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setChoices(answer.items);
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list schemas: ${(error && error.message) || error}` });
        } finally {
          setListing(false);
        }
      };

      const renderField = (spec) =>
        h(Mui.TextField, {
          key: spec.name,
          label: spec.label,
          value: form[spec.name] == null ? '' : form[spec.name],
          onChange: set(spec.name),
          size: 'small',
          type: spec.type,
          required: spec.required,
          helperText: spec.helperText,
        });

      const required = SERVER_FIELDS.every((spec) => !spec.required || String(form[spec.name] || '').trim());
      const current = form["schema"];
      const pickerChoices = choices.includes(current) || !current ? choices : [current, ...choices];
      const pickerHelp = "public if empty. Unqualified names look here first, and dbt builds models here";

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: "TimescaleDB Connection",
          imageSource: icon,
          onClose: onCancel,
          onSave: save,
          isLoading: isStoring || isCreating || isUpdating,
        }),
        h(
          Mui.Box,
          {
            component: 'form',
            onSubmit: save,
            sx: { maxWidth: 500, mx: 'auto', display: 'flex', flexDirection: 'column', gap: 2 },
          },
          h(Mui.TextField, {
            key: 'name',
            label: 'Connection Name',
            value: form.name,
            onChange: set('name'),
            size: 'small',
            required: true,
            error: Boolean(form.name) && !nameCheck.isValid,
            helperText: form.name && !nameCheck.isValid ? nameCheck.message : '',
          }),
          ...SERVER_FIELDS.map(renderField),
          h(
            Mui.TextField,
            {
              key: "sslmode",
              select: true,
              label: "SSL mode",
              value: form["sslmode"] || "disable",
              onChange: set("sslmode"),
              size: 'small',
              helperText: "Tiger Cloud: require or verify-full. Docker: disable",
            },
            ...SSL_OPTIONS.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
          ),
          h(
            Mui.Box,
            { key: "schema-row", sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
            pickerChoices.length
              ? h(
                  Mui.TextField,
                  {
                    key: "schema",
                    select: true,
                    label: "Schema",
                    value: current || '',
                    onChange: set("schema"),
                    size: 'small',
                    required: false,
                    sx: { flex: 1 },
                    helperText: pickerHelp,
                  },
                  ...pickerChoices.map((item) => h(Mui.MenuItem, { key: item, value: item }, item)),
                )
              : h(Mui.TextField, {
                  key: "schema",
                  label: "Schema",
                  value: current || '',
                  onChange: set("schema"),
                  size: 'small',
                  required: false,
                  sx: { flex: 1 },
                  helperText: pickerHelp,
                }),
            h(
              Mui.Button,
              {
                key: "list-schemas",
                type: 'button',
                size: 'small',
                variant: 'outlined',
                onClick: listChoices,
                disabled: !ipc || listing || !required,
                sx: { mt: 0.5 },
              },
              listing ? 'Listing...' : "List schemas",
            ),
          ),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            "Studio connects on its own (the driver is inside the extension). dbt also needs the dbt-timescaledb adapter (Settings > dbt Core).",
          ),
          status && h(Mui.Alert, { key: 'status', severity: status.severity }, status.text),
          h(
            Mui.Button,
            {
              key: 'test',
              type: 'button',
              variant: 'contained',
              onClick: () => test(toSave()),
              disabled: isTesting || !required,
              sx: { alignSelf: 'flex-start' },
            },
            isTesting ? 'Testing...' : 'Test Connection',
          ),
        ),
      );
    };

    return {
      activate(api) {
        ipc = api.ipc || null;
        // The tile on the add-connection screen, the form, and how the
        // connection shows in lists. Removed again when the extension is
        // disabled.
        api.connections.register({
          descriptor,
          ui: {
            icon,
            accentColor: "#FDB515",
            Form: TimescaleDBForm,
            listDetails: (conn) => `${conn.host}:${conn.port || 5432}/${conn.database || 'postgres'}`,
            // Set as db-<field>-<connection name> before dbt and Rosetta
            // run (the user name and password come from the keystore).
            envFields: ["dbname", "schema"],
            envFieldValue: (conn, field) => {
              if (field === 'dbname') return conn.database || 'postgres';
              if (field === 'schema') return conn.schema || 'public';
              return '';
            },
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { storeLogin, emptyConnection, normalize },
    };
  },
);
