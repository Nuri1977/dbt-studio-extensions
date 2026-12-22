// UI half of the Amazon Athena extension: the tile, form and icon of a
// Athena connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.athena',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'athena',
      displayName: 'Amazon Athena',
      aliases: ['aws-athena', 'awsathena'],
      capabilities: { dbt: true },
      sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
      lineageDialect: 'athena',
    };

    // A plain AT lettermark in Athena purple (not AWS's own logo).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA2NCA2NCI+PHRpdGxlPkFtYXpvbiBBdGhlbmE8L3RpdGxlPjxyZWN0IHdpZHRoPSI2NCIgaGVpZ2h0PSI2NCIgcng9IjE0IiBmaWxsPSIjOEM0RkZGIi8+PHRleHQgeD0iMzIiIHk9IjQyIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIiBmb250LWZhbWlseT0iSGVsdmV0aWNhLCBBcmlhbCwgc2Fucy1zZXJpZiIgZm9udC1zaXplPSIyNiIgZm9udC13ZWlnaHQ9IjcwMCIgZmlsbD0iI0ZGRkZGRiI+QVQ8L3RleHQ+PC9zdmc+Cg==';

    // Where queries run and where Athena writes their results.
    const SERVER_FIELDS = [
      {"name": "region", "label": "Region", "required": true, "helperText": "The AWS region of the data, such as us-east-1 or eu-central-1"},
      {"name": "workgroup", "label": "Workgroup", "helperText": "primary if empty"},
      {"name": "outputLocation", "label": "Query result location", "helperText": "An S3 path such as s3://my-bucket/athena-results/. Empty: the workgroup's own location"},
    ];
    // How Studio signs in to AWS.
    const AUTH_FIELDS = {
      keys: [
        {"name": "username", "label": "Access key ID", "required": true, "helperText": "An IAM user's access key (AKIA...)"},
        {"name": "password", "label": "Secret access key", "type": "password", "helperText": "Kept in Studio's keystore"},
      ],
      profile: [
        {"name": "profile", "label": "AWS profile", "helperText": "A profile with access keys in ~/.aws/credentials. default if empty"},
      ],
      environment: [],
    };
    const authOf = (form) => (AUTH_FIELDS[form.authType] ? form.authType : 'keys');
    const fieldsOf = (form) => [...SERVER_FIELDS, ...AUTH_FIELDS[authOf(form)]];

    const emptyConnection = (name) => ({
      ...{
            "type": "athena",
            "region": "us-east-1",
            "workgroup": "primary",
            "outputLocation": "",
            "catalog": "AwsDataCatalog",
            "database": "default",
            "authType": "keys",
            "username": "",
            "password": "",
            "profile": "",
            "endpoint": ""
      },
      name: name || '',
    });

    // Puts the login and the env fields where Studio reads them before a dbt
    // or Rosetta command runs (its keystore: db-user-<name>,
    // db-password-<name>, db-<field>-<name>), the way Studio's own forms do
    // on save. An empty value is removed. The user is the access key ID and
    // the password the secret access key.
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
        const fields = { dbname: (conn.catalog || 'AwsDataCatalog').toLowerCase(), schema: conn.database };
        for (const field of Object.keys(fields)) {
          const value = fields[field] == null ? '' : String(fields[field]);
          if (value) await secure.setConnectionField(field, value, name);
          else if (secure.deleteConnectionField) await secure.deleteConnectionField(field, name);
        }
      }
    };

    // What is saved: trimmed text, defaults filled in, only the sign-in
    // fields of the chosen way.
    const normalize = (form) => {
      const authType = authOf(form);
      const text = (value) => String(value || '').trim();
      return {
        ...form,
        type: 'athena',
        region: text(form.region),
        workgroup: text(form.workgroup) || 'primary',
        outputLocation: text(form.outputLocation),
        catalog: text(form.catalog) || 'AwsDataCatalog',
        database: text(form.database) || 'default',
        authType,
        username: authType === 'keys' ? text(form.username) : '',
        password: authType === 'keys' ? form.password || '' : '',
        profile: authType === 'profile' ? text(form.profile) : '',
        endpoint: text(form.endpoint),
      };
    };

    // Set by activate: how the form asks the main half for databases.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const AthenaForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === "athena" ? saved : {}),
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
              : { severity: 'error', text: "Athena did not answer." },
          ),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const set = (field) => (event) => {
        const { value } = event.target;
        setStatus(null);
        setForm((previous) => ({ ...previous, [field]: value }));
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
          const answer = await ipc.invoke("athena:list-databases", toSave());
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

      const required = fieldsOf(form).every((spec) => !spec.required || String(form[spec.name] || '').trim());
      const current = form["database"];
      const pickerChoices = choices.includes(current) || !current ? choices : [current, ...choices];
      const pickerHelp = "A Glue database. default if empty. Queries run here, and dbt builds models here";

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: "Amazon Athena Connection",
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
              key: 'authType',
              select: true,
              label: 'Sign in with',
              value: authOf(form),
              onChange: set('authType'),
              size: 'small',
              helperText: 'Access keys are kept in Studio\'s keystore. A profile or the environment are read on this computer',
            },
            h(Mui.MenuItem, { key: 'keys', value: 'keys' }, 'Access keys'),
            h(Mui.MenuItem, { key: 'profile', value: 'profile' }, 'AWS profile (~/.aws/credentials)'),
            h(Mui.MenuItem, { key: 'environment', value: 'environment' }, 'Environment variables (AWS_ACCESS_KEY_ID)'),
          ),
          ...AUTH_FIELDS[authOf(form)].map(renderField),
          renderField({ name: 'catalog', label: 'Data catalog', helperText: 'AwsDataCatalog (the Glue Data Catalog) if empty' }),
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
                    required: false,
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
                  required: false,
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
          renderField({ name: 'endpoint', label: 'Endpoint (optional)', helperText: 'Only for a VPC endpoint or a local stand-in, such as https://vpce-....athena.us-east-1.vpce.amazonaws.com' }),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            "Studio calls the Athena API on its own (signed requests, no AWS SDK). The login needs athena:StartQueryExecution, GetQueryExecution, GetQueryResults, StopQueryExecution, Glue read access and S3 access to the data and the result location. dbt also needs the dbt-athena-community adapter (Settings > dbt Core).",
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
            accentColor: "#8C4FFF",
            Form: AthenaForm,
            listDetails: (conn) => `${conn.region || 'us-east-1'} / ${conn.workgroup || 'primary'} / ${conn.catalog || 'AwsDataCatalog'}.${conn.database || 'default'}`,
            // Set as db-<field>-<connection name> before dbt and Rosetta
            // run (the user name and password come from the keystore).
            envFields: ["dbname", "schema"],
            envFieldValue: (conn, field) =>
              field === 'dbname'
                ? (conn.catalog || 'AwsDataCatalog').toLowerCase()
                : field === 'schema'
                  ? conn.database || 'default'
                  : '',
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
