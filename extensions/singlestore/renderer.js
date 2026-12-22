// UI half of the SingleStore extension: the tile, form and icon of a
// SingleStore connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.singlestore',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'singlestore',
      displayName: 'SingleStore',
      aliases: ['memsql', 'singlestoredb', 'helios'],
      capabilities: { dbt: true },
      sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
      lineageDialect: 'mysql',
    };

    // The SingleStore mark, as packaged by Simple Icons (CC0).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB2aWV3Qm94PSIwIDAgMjQgMjQiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+PHRpdGxlPlNpbmdsZVN0b3JlPC90aXRsZT48cGF0aCBmaWxsPSIjQUEwMEZGIiBkPSJNMTcuMDI5IDUuMDYzYy0uOTE0LTEuOTE2LTIuOC0zLjQzMi01LjExNC00LjAzM0MxMS40Ljg4NyAxMC44NTguODMgMTAuMjU4LjhjLS44ODYgMC0xLjc0My4xMTQtMi42MjkuMzQzLTIuMi42NTgtMy43NDIgMS45NDUtNC42NTcgMi45NDdDMS44MDEgNS40MzUgMS4wMyA2LjgzNy41NzIgOC4yMzhjMCAuMDI5LS4wMjguMDU3LS4wMjguMTE1Qy41MTUgOC40NjcuNCA4LjgxLjQgOC44OTZjLS4wMjkuMDU3LS4wMjkuMTQzLS4wNTcuMmwtLjA4Ni4zNDRjMCAuMDI4IDAgLjA1Ny0uMDI4LjA4Ni0uNzQzIDMuNjkuNDkgNy4wMDEgMS4yMzQgOC4yMzEuMTg1LjMwOC4zMzguNTY0LjQ5LjhDLjI3IDkuNDAzIDUuMTE2IDUuMDM1IDEwLjYzIDQuOTJjMi44ODYtLjA1NyA1Ljc3MSAxLjExNiA3LjE3MSAzLjQ2MS0uMDg2LTEuMjg3LS4xNzEtMi4wMDItLjc3MS0zLjMxOHpNMTIuNTQzIDBjMi41NzIuNzE1IDQuOTE0IDIuNTE3IDUuODg2IDQuNzIgMS40ODUgMy41NzUgMS4xNDMgOC4wOTUtLjQ4NiAxMC43ODQtMS4zNzEgMi4yMDMtMy40ODUgMy4zNzUtNS45MTQgMy4zNDctMy43NzEtLjAyOS02LjgyOC0zLjAzMi02Ljg1Ny02LjgwOCAwLTMuNzc2IDIuOTcxLTYuODk0IDYuODU3LTYuODk0LjYyOSAwIDEuNTM1LjA4NyAyLjU2My41MTYgMCAwLS43MzktLjQzOC0yLjYzOC0uNzMyQzYuNDk3IDQuMjE4LjA1OCA4LjM1MyAxLjU0NCAxNy44NzhjMi4wNTcgMy42NjIgNiA2LjE1IDEwLjQ4NSA2LjEyMiA2LjYtLjAyOSAxMi01LjQzNSAxMS45Ny0xMi4wNzJDMjQgNS41NzggMTguODMuMTcyIDEyLjU0NCAweiIvPjwvc3ZnPgo=';

    const SERVER_FIELDS = [
      {"name": "host", "label": "Host", "required": true, "helperText": "Helios: svc-<id>-dml.<region>.svc.singlestore.com. Docker: localhost"},
      {"name": "port", "label": "Port", "helperText": "3306 by default (Helios: 3333)"},
      {"name": "username", "label": "User", "required": true, "helperText": "admin on Helios; root on the Dev Image"},
      {"name": "password", "label": "Password", "type": "password", "helperText": "The user’s password"},
    ];

    const emptyConnection = (name) => ({
      ...{
            "type": "singlestore",
            "host": "localhost",
            "port": 3306,
            "username": "root",
            "password": "",
            "database": "",
            "ssl": false,
            "trustServerCertificate": false
      },
      name: name || '',
    });

    // Puts the login and the env fields where Studio reads them before a dbt
    // or Rosetta command runs (its keystore: db-user-<name>,
    // db-password-<name>, db-<field>-<name>), the way Studio's own forms do
    // on save. An empty value is removed.
    // SingleStore has no schemas inside a database: dbname and schema are
    // both the database.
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
        const fields = { dbname: conn.database, schema: conn.database };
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
      type: 'singlestore',
      host: String(form.host || '').trim(),
      port: Number(form.port) || 3306,
      username: String(form.username || '').trim(),
      database: String(form.database || '').trim(),
      ssl: Boolean(form.ssl),
      trustServerCertificate: Boolean(form.ssl && form.trustServerCertificate),
    });

    // Set by activate: how the form asks the main half for databases.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const SingleStoreForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === "singlestore" ? saved : {}),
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
              : { severity: 'error', text: "SingleStore did not answer." },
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
          if (field === 'ssl' && !checked) next.trustServerCertificate = false;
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

      // Asks the main half for the databases.
      const listChoices = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke("singlestore:list-databases", toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list databases: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setChoices(answer.items);
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list databases: ${(error && error.message) || error}` });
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
      const current = form["database"];
      const pickerChoices = choices.includes(current) || !current ? choices : [current, ...choices];
      const pickerHelp = "SingleStore has no schemas inside a database: dbt builds models here";

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: "SingleStore Connection",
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
            Mui.Box,
            { key: "database-row", sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
            pickerChoices.length
              ? h(
                  Mui.TextField,
                  {
                    key: "database",
                    select: true,
                    label: "Database",
                    value: current || '',
                    onChange: set("database"),
                    size: 'small',
                    required: true,
                    sx: { flex: 1 },
                    helperText: pickerHelp,
                  },
                  ...pickerChoices.map((item) => h(Mui.MenuItem, { key: item, value: item }, item)),
                )
              : h(Mui.TextField, {
                  key: "database",
                  label: "Database",
                  value: current || '',
                  onChange: set("database"),
                  size: 'small',
                  required: true,
                  sx: { flex: 1 },
                  helperText: pickerHelp,
                }),
            h(
              Mui.Button,
              {
                key: "list-databases",
                type: 'button',
                size: 'small',
                variant: 'outlined',
                onClick: listChoices,
                disabled: !ipc || listing || !required,
                sx: { mt: 0.5 },
              },
              listing ? 'Listing...' : "List databases",
            ),
          ),
          h(Mui.FormControlLabel, {
            key: "ssl",
            label: "Use TLS (needed on Helios)",
            control: h(Mui.Checkbox, { checked: Boolean(form["ssl"]), onChange: toggle("ssl"), size: 'small' }),
          }),
          form["ssl"] &&
            h(Mui.FormControlLabel, {
              key: 'trustServerCertificate',
              label: 'Trust the server certificate (self-signed, not checked)',
              control: h(Mui.Checkbox, {
                checked: Boolean(form.trustServerCertificate),
                onChange: toggle('trustServerCertificate'),
                size: 'small',
              }),
            }),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            "Studio connects on its own (the driver is inside the extension). dbt also needs the dbt-singlestore adapter (Settings > dbt Core).",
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
            accentColor: "#AA00FF",
            Form: SingleStoreForm,
            listDetails: (conn) => `${conn.host}:${conn.port || 3306}/${conn.database || ''}`,
            // Set as db-<field>-<connection name> before dbt and Rosetta
            // run (the user name and password come from the keystore).
            envFields: ["dbname", "schema"],
            envFieldValue: (conn, field) => (field === 'dbname' || field === 'schema' ? conn.database || '' : ''),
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
