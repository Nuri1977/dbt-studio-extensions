// UI half of the Google Cloud Datastore extension: the tile, form and icon of
// a Datastore connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.datastore',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no maintained dbt adapter for
    // Datastore, so the connection has no dbt profile.
    const descriptor = {
      type: 'datastore',
      displayName: 'Google Cloud Datastore',
      aliases: ['datastore', 'cloud datastore', 'gcp datastore', 'firestore in datastore mode', 'gql'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
      lineageDialect: 'generic',
    };

    // A neutral database mark drawn for this extension (assets/logo.svg).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPkdvb2dsZSBDbG91ZCBEYXRhc3RvcmU8L3RpdGxlPjxyZWN0IHdpZHRoPSIyNCIgaGVpZ2h0PSIyNCIgcng9IjUiIGZpbGw9IiMzNzQ3NEYiLz48ZyBmaWxsPSJub25lIiBzdHJva2U9IiNGRkZGRkYiIHN0cm9rZS13aWR0aD0iMS40IiBzdHJva2UtbGluZWNhcD0icm91bmQiIG9wYWNpdHk9IjAuNTUiPjxyZWN0IHg9IjYiIHk9IjQuNSIgd2lkdGg9IjEyIiBoZWlnaHQ9IjIuNiIgcng9IjEiLz48cmVjdCB4PSI2IiB5PSI4LjQiIHdpZHRoPSIxMiIgaGVpZ2h0PSIyLjYiIHJ4PSIxIi8+PC9nPjx0ZXh0IHg9IjEyIiB5PSIyMCIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZm9udC1mYW1pbHk9IkFyaWFsLCBIZWx2ZXRpY2EsIHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iOC41IiBmb250LXdlaWdodD0iNzAwIiBmaWxsPSIjRkZGRkZGIj5EUzwvdGV4dD48L3N2Zz4K';

    const DEFAULT_EMULATOR_HOST = 'localhost:8081';

    const AUTH_OPTIONS = [
      { value: 'adc', label: 'Application Default Credentials' },
      { value: 'keyFile', label: 'Service-account key file' },
      { value: 'emulator', label: 'Datastore emulator (no sign-in)' },
    ];

    const emptyConnection = (name) => ({
      type: 'datastore',
      name: name || '',
      projectId: '',
      databaseId: '',
      namespace: '',
      authType: 'adc',
      keyFile: '',
      emulatorHost: '',
    });

    // What is saved: trimmed text, only the field of the chosen sign-in.
    // '(default)' is the default database, saved as ''.
    const normalize = (form) => {
      const authType = AUTH_OPTIONS.some((option) => option.value === form.authType) ? form.authType : 'adc';
      const databaseId = String(form.databaseId || '').trim();
      const namespace = String(form.namespace || '').trim();
      return {
        ...form,
        type: 'datastore',
        projectId: String(form.projectId || '').trim(),
        databaseId: databaseId === '(default)' ? '' : databaseId,
        namespace: namespace === '[default]' ? '' : namespace,
        authType,
        keyFile: authType === 'keyFile' ? String(form.keyFile || '').trim() : '',
        emulatorHost:
          authType === 'emulator'
            ? String(form.emulatorHost || '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '') || DEFAULT_EMULATOR_HOST
            : '',
      };
    };

    // Set by activate: how the form asks the main half for the namespaces.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const DatastoreForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'datastore' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [namespaces, setNamespaces] = React.useState([]);
      const [listing, setListing] = React.useState(false);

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
          setStatus(ok === true ? { severity: 'success', text: 'Connected.' } : { severity: 'error', text: 'Datastore did not answer.' }),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const change = (field, value) => {
        setStatus(null);
        setForm((previous) => {
          const next = { ...previous, [field]: value };
          // The emulator's usual address, once it is chosen.
          if (field === 'authType' && value === 'emulator' && !String(previous.emulatorHost || '').trim()) {
            next.emulatorHost = DEFAULT_EMULATOR_HOST;
          }
          return next;
        });
      };
      const set = (field) => (event) => change(field, event.target.value);
      const toSave = () => normalize(form);

      const authType = AUTH_OPTIONS.some((option) => option.value === form.authType) ? form.authType : 'adc';

      // Nothing to keep in Studio's keystore: the key file stays where it is
      // and is read by the main half when it connects.
      const save = (event) => {
        if (event && event.preventDefault) event.preventDefault();
        if (!nameCheck.isValid) {
          setStatus({ severity: 'error', text: nameCheck.message });
          return;
        }
        const toStore = toSave();
        if (connection) update({ connection: { id: connection.id, connection: toStore } });
        else create({ connection: toStore });
      };

      // Asks the main half for the database's namespaces.
      const listNamespaces = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke('datastore:list-namespaces', toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list namespaces: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setNamespaces(answer.items);
            setStatus({
              severity: answer.items.length ? 'success' : 'info',
              text: answer.items.length ? `Namespaces: ${answer.items.join(', ')}` : 'Only the default namespace has entities.',
            });
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list namespaces: ${(error && error.message) || error}` });
        } finally {
          setListing(false);
        }
      };

      const textField = (spec) =>
        h(Mui.TextField, {
          key: spec.name,
          label: spec.label,
          value: form[spec.name] == null ? '' : form[spec.name],
          onChange: set(spec.name),
          size: 'small',
          required: spec.required,
          helperText: spec.helperText,
        });

      const reachable =
        Boolean(String(form.projectId || '').trim()) &&
        (authType !== 'keyFile' || Boolean(String(form.keyFile || '').trim())) &&
        (authType !== 'emulator' || Boolean(String(form.emulatorHost || '').trim()));

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Google Cloud Datastore Connection',
          imageSource: icon,
          onClose: onCancel,
          onSave: save,
          isLoading: isCreating || isUpdating,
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
          textField({
            name: 'projectId',
            label: 'Project ID',
            required: true,
            helperText: 'The Google Cloud project, such as my-project-123. With the emulator: the project it was started with',
          }),
          textField({
            name: 'databaseId',
            label: 'Database ID (optional)',
            helperText: 'Empty for the (default) database; a named Firestore database in Datastore mode otherwise',
          }),
          h(
            Mui.TextField,
            { key: 'authType', select: true, label: 'Sign in with', value: authType, onChange: set('authType'), size: 'small' },
            ...AUTH_OPTIONS.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
          ),
          authType === 'keyFile' &&
            textField({
              name: 'keyFile',
              label: 'Service-account key file',
              required: true,
              helperText: 'Path to the JSON key of a service account with a Datastore role. The file stays where it is; only service-account keys are accepted',
            }),
          authType === 'emulator' &&
            textField({
              name: 'emulatorHost',
              label: 'Emulator host',
              required: true,
              helperText: 'host:port of gcloud beta emulators datastore start, such as localhost:8081',
            }),
          authType === 'adc' &&
            h(
              Mui.Alert,
              { key: 'adc-note', severity: 'info' },
              'Uses the credentials of "gcloud auth application-default login" on this computer, the file named by GOOGLE_APPLICATION_CREDENTIALS, or the attached service account on Google Cloud.',
            ),
          h(
            Mui.Box,
            { key: 'namespace-row', sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
            h(Mui.Autocomplete, {
              freeSolo: true,
              options: namespaces,
              inputValue: form.namespace == null ? '' : String(form.namespace),
              onInputChange: (_event, value) => change('namespace', value || ''),
              sx: { flex: 1 },
              renderInput: (params) =>
                h(Mui.TextField, {
                  ...params,
                  label: 'Namespace (optional)',
                  size: 'small',
                  helperText: 'Queries read this namespace, and the Data tree shows only it. Empty: the default namespace for queries, all namespaces in the Data tree',
                }),
            }),
            h(
              Mui.Button,
              {
                key: 'list-namespaces',
                type: 'button',
                size: 'small',
                variant: 'outlined',
                onClick: listNamespaces,
                disabled: !ipc || listing || !reachable,
                sx: { mt: 0.5, whiteSpace: 'nowrap' },
              },
              listing ? 'Listing...' : 'List namespaces',
            ),
          ),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio connects over the Datastore API with the client inside the extension. The SQL Editor and notebooks run GQL (SELECT * FROM customers WHERE active = true); FROM namespace.kind reads another namespace. There is no maintained dbt adapter for Datastore, so this connection has no dbt profile.',
          ),
          status && h(Mui.Alert, { key: 'status', severity: status.severity }, status.text),
          h(
            Mui.Button,
            {
              key: 'test',
              type: 'button',
              variant: 'contained',
              onClick: () => test(toSave()),
              disabled: isTesting || !reachable,
              sx: { alignSelf: 'flex-start' },
            },
            isTesting ? 'Testing...' : 'Test Connection',
          ),
        ),
      );
    };

    const listDetails = (conn) => {
      const target = conn.databaseId ? `${conn.projectId}/${conn.databaseId}` : String(conn.projectId || '');
      const parts = [target];
      if (conn.namespace) parts.push(conn.namespace);
      if (conn.authType === 'emulator') parts.push(`emulator ${conn.emulatorHost || DEFAULT_EMULATOR_HOST}`);
      return parts.join(' · ');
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
            accentColor: '#37474F',
            Form: DatastoreForm,
            listDetails,
            // No dbt profile, so no fields to set before dbt runs.
            envFields: [],
            envFieldValue: () => '',
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { emptyConnection, normalize, listDetails, AUTH_OPTIONS },
    };
  },
);
