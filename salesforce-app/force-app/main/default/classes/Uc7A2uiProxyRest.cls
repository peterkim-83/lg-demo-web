@RestResource(urlMapping='/uc7/a2ui/*')
global with sharing class Uc7A2uiProxyRest {
    private static final String NAMED_CREDENTIAL = 'callout:UC7_OCI_FastAPI';
    private static final Integer CALLOUT_TIMEOUT_MS = 120000;
    private static final Pattern SAFE_SESSION_ID = Pattern.compile('^[A-Za-z0-9_-]{1,128}$');

    private static String extractSubPath() {
        String uri = RestContext.request != null ? RestContext.request.requestURI : '';
        if (String.isBlank(uri)) {
            return '';
        }
        Integer idx = uri.indexOf('/uc7/a2ui/');
        String sub = idx >= 0 ? uri.substring(idx + '/uc7/a2ui/'.length()) : uri;
        while (sub.startsWith('/')) {
            sub = sub.substring(1);
        }
        while (sub.endsWith('/')) {
            sub = sub.substring(0, sub.length() - 1);
        }
        return sub;
    }

    private static void writeJson(Integer statusCode, Object payload) {
        RestResponse res = RestContext.response;
        res.statusCode = statusCode;
        res.addHeader('Content-Type', 'application/json; charset=UTF-8');
        res.addHeader('Cache-Control', 'no-store');
        res.responseBody = Blob.valueOf(JSON.serialize(payload));
    }

    private static void writeRawJson(Integer statusCode, String body) {
        RestResponse res = RestContext.response;
        res.statusCode = statusCode;
        res.addHeader('Content-Type', 'application/json; charset=UTF-8');
        res.addHeader('Cache-Control', 'no-store');
        res.responseBody = Blob.valueOf(String.isBlank(body) ? '{}' : body);
    }

    @HttpGet
    global static void handleGet() {
        String subPath = extractSubPath().toLowerCase();
        if (subPath == 'health') {
            HttpRequest req = new HttpRequest();
            req.setEndpoint(NAMED_CREDENTIAL + '/uc7/a2ui/health');
            req.setMethod('GET');
            req.setHeader('Accept', 'application/json');
            req.setTimeout(30000);
            try {
                HttpResponse resp = new Http().send(req);
                if (resp.getStatusCode() == 200) {
                    Object parsed = JSON.deserializeUntyped(resp.getBody());
                    if (parsed instanceof Map<String, Object>) {
                        Map<String, Object> outMap = (Map<String, Object>) parsed;
                        outMap.put('salesforceUser', UserInfo.getUserName());
                        outMap.put('orgId', UserInfo.getOrganizationId());
                        outMap.put('namedCredential', 'UC7_OCI_FastAPI');
                        writeJson(200, outMap);
                        return;
                    }
                }
                writeRawJson(resp.getStatusCode(), resp.getBody());
            } catch (System.CalloutException e) {
                Map<String, Object> pending = new Map<String, Object>{
                    'status' => 'credential_pending',
                    'serviceAuthConfigured' => false,
                    'namedCredential' => 'UC7_OCI_FastAPI',
                    'salesforceUser' => UserInfo.getUserName(),
                    'error' => e.getMessage(),
                    'hint' => 'Add ApiKey parameter on External Credential UC7_OCI_FastAPI_Cred -> UC7_Service_Principal matching OCI serviceApiKey.'
                };
                writeJson(200, pending);
            }
            return;
        }

        if (subPath == 'crm') {
            List<Map<String, Object>> accountRows = new List<Map<String, Object>>();
            for (Account acc : [
                SELECT Id, Name, Industry, Type, BillingCity, BillingState
                FROM Account
                WITH USER_MODE
                ORDER BY LastModifiedDate DESC
                LIMIT 25
            ]) {
                accountRows.add(new Map<String, Object>{
                    'id' => acc.Id,
                    'name' => acc.Name,
                    'industry' => acc.Industry,
                    'type' => acc.Type,
                    'billingCity' => acc.BillingCity,
                    'billingState' => acc.BillingState
                });
            }

            List<Map<String, Object>> oppRows = new List<Map<String, Object>>();
            for (Opportunity opp : [
                SELECT Id, Name, StageName, Amount, CloseDate, AccountId, Account.Name
                FROM Opportunity
                WITH USER_MODE
                ORDER BY LastModifiedDate DESC
                LIMIT 25
            ]) {
                oppRows.add(new Map<String, Object>{
                    'id' => opp.Id,
                    'name' => opp.Name,
                    'stageName' => opp.StageName,
                    'amount' => opp.Amount,
                    'closeDate' => opp.CloseDate != null ? String.valueOf(opp.CloseDate) : null,
                    'accountId' => opp.AccountId,
                    'accountName' => opp.Account != null ? opp.Account.Name : null
                });
            }

            writeJson(200, new Map<String, Object>{
                'salesforceUser' => UserInfo.getUserName(),
                'accounts' => accountRows,
                'opportunities' => oppRows
            });
            return;
        }

        writeJson(404, new Map<String, Object>{ 'error' => 'Unsupported GET route: ' + subPath });
    }

    @HttpPost
    global static void handlePost() {
        String subPath = extractSubPath().toLowerCase();
        String rawBody = (RestContext.request != null && RestContext.request.requestBody != null)
            ? RestContext.request.requestBody.toString()
            : '';

        Map<String, Object> payload;
        try {
            Object parsed = String.isBlank(rawBody) ? new Map<String, Object>() : JSON.deserializeUntyped(rawBody);
            if (!(parsed instanceof Map<String, Object>)) {
                writeJson(400, new Map<String, Object>{ 'error' => 'JSON object body required' });
                return;
            }
            payload = (Map<String, Object>) parsed;
        } catch (Exception e) {
            writeJson(400, new Map<String, Object>{ 'error' => 'Invalid JSON body: ' + e.getMessage() });
            return;
        }

        if (subPath == 'stream-token') {
            HttpRequest req = new HttpRequest();
            req.setEndpoint(NAMED_CREDENTIAL + '/uc7/a2ui/auth/stream-token');
            req.setMethod('POST');
            req.setHeader('Content-Type', 'application/json');
            req.setHeader('Accept', 'application/json');
            req.setHeader('X-Salesforce-User', UserInfo.getUserName());
            req.setHeader('X-Salesforce-Org-Id', UserInfo.getOrganizationId());
            req.setTimeout(15000);
            req.setBody('{}');

            try {
                HttpResponse resp = new Http().send(req);
                writeRawJson(resp.getStatusCode(), resp.getBody());
            } catch (System.CalloutException e) {
                writeJson(502, new Map<String, Object>{
                    'error' => e.getMessage(),
                    'code' => 'CALLOUT_ERROR',
                    'hint' => 'Verify External Credential UC7_OCI_FastAPI_Cred ApiKey parameter and OCI availability.'
                });
            }
            return;
        }

        // @deprecated-in-phase2: Graceful Fallback only when browser Direct SSE is unavailable.
        if (subPath == 'turn') {
            payload.put('stream', false);
            HttpRequest req = new HttpRequest();
            req.setEndpoint(NAMED_CREDENTIAL + '/uc7/a2ui/turn');
            req.setMethod('POST');
            req.setHeader('Content-Type', 'application/json');
            req.setHeader('Accept', 'application/json');
            req.setHeader('X-Salesforce-User', UserInfo.getUserName());
            req.setTimeout(CALLOUT_TIMEOUT_MS);
            req.setBody(JSON.serialize(payload));

            try {
                HttpResponse resp = new Http().send(req);
                writeRawJson(resp.getStatusCode(), resp.getBody());
            } catch (System.CalloutException e) {
                writeJson(502, new Map<String, Object>{
                    'error' => e.getMessage(),
                    'code' => 'CALLOUT_ERROR',
                    'hint' => 'Verify External Credential UC7_OCI_FastAPI_Cred ApiKey parameter and OCI availability.'
                });
            }
            return;
        }

        if (subPath == 'crm/opportunity') {
            String oppName = payload.get('name') != null ? String.valueOf(payload.get('name')).trim() : '';
            if (String.isBlank(oppName)) {
                writeJson(400, new Map<String, Object>{ 'error' => 'Opportunity name is required' });
                return;
            }

            String stageName = payload.get('stageName') != null ? String.valueOf(payload.get('stageName')).trim() : '';
            Date closeDate = Date.today().addDays(30);
            if (payload.get('closeDate') != null) {
                String rawDate = String.valueOf(payload.get('closeDate')).trim();
                if (!String.isBlank(rawDate)) {
                    try {
                        closeDate = Date.valueOf(rawDate);
                    } catch (Exception e) {
                        writeJson(400, new Map<String, Object>{ 'error' => 'Invalid closeDate (expected YYYY-MM-DD)' });
                        return;
                    }
                }
            }

            Opportunity opp = new Opportunity(
                Name = oppName.left(120),
                StageName = String.isBlank(stageName) ? 'Proposal/Price Quote' : stageName.left(40),
                CloseDate = closeDate
            );

            if (payload.get('accountId') != null) {
                String accId = String.valueOf(payload.get('accountId')).trim();
                if (!String.isBlank(accId)) {
                    try {
                        opp.AccountId = Id.valueOf(accId);
                    } catch (Exception e) {
                        writeJson(400, new Map<String, Object>{ 'error' => 'Invalid accountId' });
                        return;
                    }
                }
            }

            if (payload.get('amount') != null && String.valueOf(payload.get('amount')).trim() != '') {
                try {
                    Decimal amt = Decimal.valueOf(String.valueOf(payload.get('amount')).trim());
                    if (amt > 0) {
                        opp.Amount = amt;
                    }
                } catch (Exception e) {
                    writeJson(400, new Map<String, Object>{ 'error' => 'Invalid numeric amount' });
                    return;
                }
            }

            if (payload.get('description') != null) {
                String descText = String.valueOf(payload.get('description')).trim();
                if (!String.isBlank(descText)) {
                    opp.Description = descText.left(32000);
                }
            }

            try {
                Database.insert(opp, AccessLevel.USER_MODE);
                writeJson(201, new Map<String, Object>{
                    'created' => true,
                    'id' => opp.Id,
                    'name' => opp.Name,
                    'stageName' => opp.StageName,
                    'amount' => opp.Amount,
                    'accountId' => opp.AccountId,
                    'url' => URL.getOrgDomainUrl().toExternalForm() + '/lightning/r/Opportunity/' + opp.Id + '/view'
                });
            } catch (Exception e) {
                writeJson(400, new Map<String, Object>{ 'error' => e.getMessage() });
            }
            return;
        }

        writeJson(404, new Map<String, Object>{ 'error' => 'Unsupported POST route: ' + subPath });
    }

    @HttpDelete
    global static void handleDelete() {
        String subPath = extractSubPath();
        if (!subPath.toLowerCase().startsWith('sessions/')) {
            writeJson(404, new Map<String, Object>{ 'error' => 'Unsupported DELETE route: ' + subPath });
            return;
        }
        String sessionId = subPath.substring('sessions/'.length()).trim();
        if (String.isBlank(sessionId) || !SAFE_SESSION_ID.matcher(sessionId).matches()) {
            writeJson(400, new Map<String, Object>{ 'error' => 'Invalid sessionId format' });
            return;
        }

        HttpRequest req = new HttpRequest();
        req.setEndpoint(NAMED_CREDENTIAL + '/uc7/a2ui/sessions/' + EncodingUtil.urlEncode(sessionId, 'UTF-8'));
        req.setMethod('DELETE');
        req.setHeader('Accept', 'application/json');
        req.setHeader('X-Salesforce-User', UserInfo.getUserName());
        req.setTimeout(30000);

        try {
            HttpResponse resp = new Http().send(req);
            writeRawJson(resp.getStatusCode(), resp.getBody());
        } catch (System.CalloutException e) {
            writeJson(502, new Map<String, Object>{
                'error' => e.getMessage(),
                'code' => 'CALLOUT_ERROR'
            });
        }
    }
}
