{{- define "sabbora.fullname" -}}
{{- if contains .Chart.Name .Release.Name -}}
{{- .Release.Name | trunc 50 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name .Chart.Name | trunc 50 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}

{{- define "sabbora.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version }}
app.kubernetes.io/name: {{ .Chart.Name }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end -}}

{{/* selector labels of one component: include "sabbora.selector" (list . "web") */}}
{{- define "sabbora.selector" -}}
app.kubernetes.io/name: {{ (index . 0).Chart.Name }}
app.kubernetes.io/instance: {{ (index . 0).Release.Name }}
app.kubernetes.io/component: {{ index . 1 }}
{{- end -}}

{{/* image of one of our components: web, realtime, tools */}}
{{- define "sabbora.image" -}}
{{- $ := index . 0 -}}
{{- printf "%s/%s-%s:%s" $.Values.image.registry $.Values.image.repository (index . 1) ($.Values.image.tag | default $.Chart.AppVersion) -}}
{{- end -}}

{{- define "sabbora.secretName" -}}
{{- .Values.existingSecret | default (printf "%s-secrets" (include "sabbora.fullname" .)) -}}
{{- end -}}

{{- define "sabbora.serviceAccountName" -}}
{{- if .Values.serviceAccount.create -}}
{{- .Values.serviceAccount.name | default (include "sabbora.fullname" .) -}}
{{- else -}}
{{- .Values.serviceAccount.name | default "default" -}}
{{- end -}}
{{- end -}}

{{/* one value of the chart's Secret: what is set, else what is already stored, else generated */}}
{{- define "sabbora.secretValue" -}}
{{- $ := index . 0 -}}{{- $key := index . 1 -}}{{- $given := index . 2 -}}{{- $gen := index . 3 -}}
{{- $existing := lookup "v1" "Secret" $.Release.Namespace (printf "%s-secrets" (include "sabbora.fullname" $)) -}}
{{- if $given -}}
{{- $given -}}
{{- else if and $existing (hasKey $existing.data $key) -}}
{{- index $existing.data $key | b64dec -}}
{{- else -}}
{{- $gen -}}
{{- end -}}
{{- end -}}

{{/* env shared by web, realtime and the migration job */}}
{{- define "sabbora.env" -}}
- name: APP_URL
  value: {{ required "appUrl is required (the public URL, e.g. https://board.example.com)" .Values.appUrl | quote }}
- name: NODE_ENV
  value: production
{{- range $name, $key := dict "APP_SECRET" "APP_SECRET" "APP_ENCRYPTION_KEY" "APP_ENCRYPTION_KEY" "OIDC_CLIENT_SECRET" "OIDC_CLIENT_SECRET" "ROOT_PASSWORD" "ROOT_PASSWORD" "DATABASE_URL" "DATABASE_URL" "REDIS_URL" "REDIS_URL" "S3_ACCESS_KEY" "S3_ACCESS_KEY" "S3_SECRET_KEY" "S3_SECRET_KEY" }}
- name: {{ $name }}
  valueFrom:
    secretKeyRef:
      name: {{ include "sabbora.secretName" $ }}
      key: {{ $key }}
{{- end }}
- name: OIDC_ISSUER
  value: {{ required "oidc.issuer is required" .Values.oidc.issuer | quote }}
- name: OIDC_CLIENT_ID
  value: {{ .Values.oidc.clientId | quote }}
- name: OIDC_SCOPES
  value: {{ .Values.oidc.scopes | quote }}
- name: OIDC_GROUPS_CLAIM
  value: {{ .Values.oidc.groupsClaim | quote }}
- name: OIDC_ADMIN_GROUPS
  value: {{ .Values.oidc.adminGroups | quote }}
- name: OIDC_ALLOWED_GROUPS
  value: {{ .Values.oidc.allowedGroups | quote }}
- name: S3_ENDPOINT
  value: {{ include "sabbora.s3Endpoint" . | quote }}
- name: S3_REGION
  value: {{ .Values.s3.region | quote }}
- name: S3_BUCKET
  value: {{ .Values.s3.bucket | quote }}
- name: KROKI_URL
  value: {{ if .Values.kroki.enabled }}{{ printf "http://%s-kroki:8000" (include "sabbora.fullname" .) | quote }}{{ else }}""{{ end }}
- name: MAX_LINK_ROLE
  value: {{ .Values.policy.maxLinkRole | quote }}
- name: SHARE_LINK_MAX_DAYS
  value: {{ .Values.policy.shareLinkMaxDays | quote }}
- name: PUBLIC_EMBEDS_ENABLED
  value: {{ .Values.policy.publicEmbedsEnabled | quote }}
- name: EMBED_FRAME_ANCESTORS
  value: {{ .Values.policy.embedFrameAncestors | quote }}
- name: ALLOW_SHARE_WITH_GUESTS
  value: {{ .Values.policy.allowShareWithGuests | quote }}
- name: ALLOW_MEMBER_CREATE_GROUPS
  value: {{ .Values.policy.allowMemberCreateGroups | quote }}
- name: API_TOKEN_MAX_DAYS
  value: {{ .Values.policy.apiTokenMaxDays | quote }}
- name: MCP_RATE_LIMIT_PER_MIN
  value: {{ .Values.policy.mcpRateLimitPerMin | quote }}
- name: LIBRARY_CATALOG_URL
  value: {{ .Values.policy.libraryCatalogUrl | quote }}
- name: LIBRARY_ALLOWED_HOSTS
  value: {{ .Values.policy.libraryAllowedHosts | quote }}
- name: ICON_SOURCE_URL
  value: {{ .Values.policy.iconSourceUrl | quote }}
- name: TEAMS_ENABLED
  value: {{ .Values.teams.enabled | quote }}
- name: TEAMS_APP_ID
  value: {{ .Values.teams.appId | quote }}
- name: ROOT_EMAIL
  value: {{ required "root.email is required (the break-glass admin)" .Values.root.email | quote }}
- name: ROOT_LOGIN_ENABLED
  value: {{ .Values.root.loginEnabled | quote }}
- name: ROOT_ALLOWED_IPS
  value: {{ .Values.root.allowedIps | quote }}
{{- with .Values.extraEnv }}
{{ toYaml . }}
{{- end }}
{{- end -}}

{{- define "sabbora.s3Endpoint" -}}
{{- if .Values.seaweedfs.enabled -}}
{{- printf "http://%s-seaweedfs:8333" (include "sabbora.fullname" .) -}}
{{- else -}}
{{- required "s3.endpoint is required when seaweedfs.enabled=false" .Values.s3.endpoint -}}
{{- end -}}
{{- end -}}

{{- define "sabbora.podSecurity" -}}
securityContext:
  {{- toYaml .Values.podSecurityContext | nindent 2 }}
{{- end -}}
