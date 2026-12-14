@RestResource(urlMapping='/uc7/a2ui/*')
global with sharing class Uc7A2uiProxyRest {
    private static final String NAMED_CREDENTIAL = 'callout:UC7_OCI_FastAPI';
    private static final Integer CALLOUT_TIMEOUT_MS = 120000;
    private static final Pattern SAFE_SESSION_ID = Pattern.compile('^[A-Za-z0-9_-]{1,128}$');
    private static final Pattern SAFE_PARTNER_ID = Pattern.compile('^[A-Za-z0-9_-]{1,64}$');
    private static final Pattern SAFE_PERSONA = Pattern.compile('^[A-Za-z0-9_-]{1,40}$');

    private static String extractSubPath() {
        String uri = RestContext.request != null ? RestContext.request.requestURI : '';
        if (String.isBlank(uri)) {
            return '';
        }
        Integer qIdx = uri.indexOf('?');
        if (qIdx >= 0) {
            uri = uri.substring(0, qIdx);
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

    private static String getQueryParam(String key) {
        if (RestContext.request != null && RestContext.request.params != null && RestContext.request.params.containsKey(key)) {
            String v = RestContext.request.params.get(key);
            return v != null ? v.trim() : '';
        }
        String uri = RestContext.request != null ? RestContext.request.requestURI : '';
        if (String.isBlank(uri)) {
            return '';
        }
        Integer qIdx = uri.indexOf('?');
        if (qIdx < 0 || qIdx + 1 >= uri.length()) {
            return '';
        }
        String qs = uri.substring(qIdx + 1);
        for (String pair : qs.split('&')) {
            List<String> kv = pair.split('=', 2);
            if (kv.size() >= 1 && EncodingUtil.urlDecode(kv[0], 'UTF-8') == key) {
                return kv.size() == 2 ? EncodingUtil.urlDecode(kv[1], 'UTF-8').trim() : '';
            }
        }
        return '';
    }

    private static String appendPersonaQuery(String endpointPath) {
        String persona = getQueryParam('persona');
        if (String.isBlank(persona) || !SAFE_PERSONA.matcher(persona).matches()) {
            return endpointPath;
        }
        String sep = endpointPath.contains('?') ? '&' : '?';
        return endpointPath + sep + 'persona=' + EncodingUtil.urlEncode(persona, 'UTF-8');
    }

    private static String getAuthoritativeSfUser() {
        String email = UserInfo.getUserEmail();
        return String.isNotBlank(email) ? email : UserInfo.getUserName();
    }

    private static Boolean isSafePartnerId(String val) {
        return String.isNotBlank(val) && SAFE_PARTNER_ID.matcher(val).matches();
    }

    private static String stringOrEmpty(Object val) {
        return val == null ? '' : String.valueOf(val).trim();
    }

    private static Decimal toDecimalOrNull(Object val) {
        if (val == null) {
            return null;
        }
        String s = String.valueOf(val).trim();
        if (String.isBlank(s)) {
            return null;
        }
        try {
            return Decimal.valueOf(s);
        } catch (Exception e) {
            return null;
        }
    }

    private static Id toValidIdOrNull(Object rawId) {
        String s = stringOrEmpty(rawId);
        if (String.isBlank(s) || (s.length() != 15 && s.length() != 18)) {
            return null;
        }
        try {
            return Id.valueOf(s);
        } catch (Exception e) {
            return null;
        }
    }

    @TestVisible
    private static Date parseCloseDateOrDefault(Object rawDate) {
        String s = stringOrEmpty(rawDate);
        if (String.isNotBlank(s)) {
            try {
                return Date.valueOf(s.left(10));
            } catch (Exception e) {
                // Fallback below
            }
        }
        return Date.today().addDays(90);
    }

    private static String extractBracketKey(String title) {
        if (String.isBlank(title) || !title.startsWith('[')) {
            return '';
        }
        Integer closeIdx = title.indexOf(']');
        if (closeIdx <= 1) {
            return '';
        }
        return title.substring(1, closeIdx).trim();
    }

    private static String buildTaskSubject(Map<String, Object> reqItem) {
        String reqId = stringOrEmpty(reqItem.get('request_id'));
        String reqType = stringOrEmpty(reqItem.get('request_type'));
        String projName = stringOrEmpty(reqItem.get('project_name'));
        String rawSubj = stringOrEmpty(reqItem.get('subject'));
        if (rawSubj.startsWith('[' + reqId + ']')) {
            return rawSubj.left(255);
        }
        String summary = '';
        Object buyerObj = reqItem.get('buyer_payload');
        if (buyerObj instanceof Map<String, Object>) {
            summary = stringOrEmpty(((Map<String, Object>) buyerObj).get('summary'));
        }
        String base = '[' + reqId + '][UC7-' + (String.isNotBlank(reqType) ? reqType : 'REQ') + '] ';
        base += String.isNotBlank(projName) ? projName : stringOrEmpty(reqItem.get('project_id'));
        if (String.isNotBlank(summary)) {
            base += ' - ' + summary;
        }
        return base.left(255);
    }

    private static String buildTaskDescription(Map<String, Object> reqItem) {
        List<String> lines = new List<String>();
        String reqId = stringOrEmpty(reqItem.get('request_id'));
        String projId = stringOrEmpty(reqItem.get('project_id'));
        String revId = stringOrEmpty(reqItem.get('quote_revision_id'));
        String reqType = stringOrEmpty(reqItem.get('request_type'));
        String projName = stringOrEmpty(reqItem.get('project_name'));
        String company = stringOrEmpty(reqItem.get('company_name'));

        if (String.isNotBlank(reqId)) lines.add('Request ID: ' + reqId);
        if (String.isNotBlank(projId)) lines.add('Project ID: ' + projId);
        if (String.isNotBlank(revId)) lines.add('Quote Revision ID: ' + revId);
        if (String.isNotBlank(reqType)) lines.add('Request Type: ' + reqType);
        if (String.isNotBlank(company)) lines.add('Partner: ' + company);
        if (String.isNotBlank(projName)) lines.add('Project: ' + projName);

        Object buyerObj = reqItem.get('buyer_payload');
        if (buyerObj instanceof Map<String, Object>) {
            String summary = stringOrEmpty(((Map<String, Object>) buyerObj).get('summary'));
            if (String.isNotBlank(summary)) {
                lines.add('Partner Summary: ' + summary);
            }
        }
        if (reqType == 'COI') {
            Object rawLogiLines = reqItem.get('logistics_summary_lines');
            if (!(rawLogiLines instanceof List<Object>) && (buyerObj instanceof Map<String, Object>)) {
                Object ls = ((Map<String, Object>) buyerObj).get('logistics_summary');
                if (ls instanceof Map<String, Object>) {
                    rawLogiLines = ((Map<String, Object>) ls).get('summary_lines');
                }
            }
            if (rawLogiLines instanceof List<Object> && !((List<Object>) rawLogiLines).isEmpty()) {
                lines.add('');
                lines.add('Logistics Summary:');
                for (Object ln : (List<Object>) rawLogiLines) {
                    String s = stringOrEmpty(ln);
                    if (String.isNotBlank(s)) {
                        lines.add('- ' + s);
                    }
                }
            }
        }
        return String.join(lines, '\n').left(32000);
    }

    private static Id resolveSingleAccountId(Object rawSfAccountId, Object rawCompanyName) {
        Id candidateId = toValidIdOrNull(rawSfAccountId);
        String companyName = stringOrEmpty(rawCompanyName);
        if (candidateId == null && String.isBlank(companyName)) {
            return null;
        }
        List<Account> found = new List<Account>();
        if (candidateId != null && String.isNotBlank(companyName)) {
            found = [SELECT Id, Name FROM Account WHERE Id = :candidateId OR Name = :companyName WITH USER_MODE LIMIT 5];
        } else if (candidateId != null) {
            found = [SELECT Id, Name FROM Account WHERE Id = :candidateId WITH USER_MODE LIMIT 1];
        } else {
            found = [SELECT Id, Name FROM Account WHERE Name = :companyName WITH USER_MODE LIMIT 1];
        }
        for (Account acc : found) {
            if (candidateId != null && acc.Id == candidateId) {
                return acc.Id;
            }
        }
        for (Account acc : found) {
            if (String.isNotBlank(companyName) && acc.Name != null && acc.Name.equalsIgnoreCase(companyName)) {
                return acc.Id;
            }
        }
        return null;
    }

    private static String lightningUrl(String sobjectApiName, Id recordId) {
        if (recordId == null) {
            return null;
        }
        return URL.getOrgDomainUrl().toExternalForm() + '/lightning/r/' + sobjectApiName + '/' + recordId + '/view';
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

    private static void forwardPartnerCall(String method, String ociPathWithPersona, Map<String, Object> payload) {
        HttpRequest req = new HttpRequest();
        req.setEndpoint(NAMED_CREDENTIAL + ociPathWithPersona);
        req.setMethod(method);
        req.setHeader('Accept', 'application/json');
        req.setHeader('X-Salesforce-User', getAuthoritativeSfUser());
        req.setTimeout(30000);
        if (method == 'POST' || method == 'PATCH') {
            req.setHeader('Content-Type', 'application/json');
            req.setBody(JSON.serialize(payload != null ? payload : new Map<String, Object>()));
        }
        try {
            HttpResponse resp = new Http().send(req);
            writeRawJson(resp.getStatusCode(), resp.getBody());
        } catch (System.CalloutException e) {
            writeJson(502, new Map<String, Object>{
                'error' => e.getMessage(),
                'code' => 'CALLOUT_ERROR',
                'hint' => 'Verify External Credential UC7_OCI_FastAPI_Cred and backend availability.'
            });
        }
    }

    private static void handlePartnerGetProjectEnriched(String projectId) {
        String endpoint = appendPersonaQuery('/uc7/partner/projects/' + EncodingUtil.urlEncode(projectId, 'UTF-8'));
        HttpRequest req = new HttpRequest();
        req.setEndpoint(NAMED_CREDENTIAL + endpoint);
        req.setMethod('GET');
        req.setHeader('Accept', 'application/json');
        req.setHeader('X-Salesforce-User', getAuthoritativeSfUser());
        req.setTimeout(30000);

        HttpResponse resp;
        try {
            resp = new Http().send(req);
        } catch (System.CalloutException e) {
            writeJson(502, new Map<String, Object>{ 'error' => e.getMessage(), 'code' => 'CALLOUT_ERROR' });
            return;
        }
        if (resp.getStatusCode() != 200) {
            writeRawJson(resp.getStatusCode(), resp.getBody());
            return;
        }
        try {
            Object parsed = JSON.deserializeUntyped(resp.getBody());
            if (!(parsed instanceof Map<String, Object>)) {
                writeRawJson(resp.getStatusCode(), resp.getBody());
                return;
            }
            Map<String, Object> projMap = (Map<String, Object>) parsed;
            Opportunity matchedOpp = null;
            Id linkedOppId = toValidIdOrNull(projMap.get('sf_opportunity_id'));
            if (linkedOppId != null) {
                List<Opportunity> byId = [SELECT Id, Name, StageName, Amount, CloseDate FROM Opportunity WHERE Id = :linkedOppId WITH USER_MODE LIMIT 1];
                if (!byId.isEmpty()) {
                    matchedOpp = byId[0];
                }
            }
            if (matchedOpp == null) {
                String prefix = '[' + projectId + ']%';
                List<Opportunity> byPrefix = [SELECT Id, Name, StageName, Amount, CloseDate FROM Opportunity WHERE Name LIKE :prefix WITH USER_MODE LIMIT 1];
                if (!byPrefix.isEmpty()) {
                    matchedOpp = byPrefix[0];
                }
            }
            if (matchedOpp != null) {
                projMap.put('sf_opportunity_id', matchedOpp.Id);
                projMap.put('sf_opportunity_url', lightningUrl('Opportunity', matchedOpp.Id));
                projMap.put('sf_opp_stage', matchedOpp.StageName);
                projMap.put('sf_opp_amount', matchedOpp.Amount);
            }
            writeJson(200, projMap);
        } catch (Exception e) {
            writeRawJson(resp.getStatusCode(), resp.getBody());
        }
    }

    // Sales Cloud -> Partner Return Path (Read-Only, 0 DML)
    private static void handlePartnerListRequestsWithSalesCloudMerge() {
        String projectId = getQueryParam('project_id');
        if (String.isNotBlank(projectId) && !isSafePartnerId(projectId)) {
            writeJson(400, new Map<String, Object>{ 'error' => 'Invalid project_id format' });
            return;
        }
        String endpoint = '/uc7/partner/requests';
        if (String.isNotBlank(projectId)) {
            endpoint += '?project_id=' + EncodingUtil.urlEncode(projectId, 'UTF-8');
        }
        endpoint = appendPersonaQuery(endpoint);

        HttpRequest req = new HttpRequest();
        req.setEndpoint(NAMED_CREDENTIAL + endpoint);
        req.setMethod('GET');
        req.setHeader('Accept', 'application/json');
        req.setHeader('X-Salesforce-User', getAuthoritativeSfUser());
        req.setTimeout(30000);

        HttpResponse resp;
        try {
            resp = new Http().send(req);
        } catch (System.CalloutException e) {
            writeJson(502, new Map<String, Object>{ 'error' => e.getMessage(), 'code' => 'CALLOUT_ERROR' });
            return;
        }
        if (resp.getStatusCode() != 200) {
            writeRawJson(resp.getStatusCode(), resp.getBody());
            return;
        }

        Map<String, Object> bodyMap;
        try {
            Object parsed = JSON.deserializeUntyped(resp.getBody());
            if (!(parsed instanceof Map<String, Object>)) {
                writeRawJson(resp.getStatusCode(), resp.getBody());
                return;
            }
            bodyMap = (Map<String, Object>) parsed;
        } catch (Exception e) {
            writeRawJson(resp.getStatusCode(), resp.getBody());
            return;
        }

        Object rawReqs = bodyMap.get('requests');
        if (!(rawReqs instanceof List<Object>)) {
            writeJson(200, bodyMap);
            return;
        }

        List<Map<String, Object>> items = new List<Map<String, Object>>();
        Set<Id> taskIds = new Set<Id>();
        Set<Id> oppIds = new Set<Id>();
        Set<String> reqPrefixes = new Set<String>();
        Set<String> projPrefixes = new Set<String>();

        for (Object o : (List<Object>) rawReqs) {
            if (!(o instanceof Map<String, Object>)) {
                continue;
            }
            Map<String, Object> item = (Map<String, Object>) o;
            items.add(item);
            Id tId = toValidIdOrNull(item.get('sf_request_id'));
            Id oId = toValidIdOrNull(item.get('sf_opportunity_id'));
            if (tId != null) taskIds.add(tId);
            if (oId != null) oppIds.add(oId);
            String rId = stringOrEmpty(item.get('request_id'));
            String pId = stringOrEmpty(item.get('project_id'));
            if (isSafePartnerId(rId)) reqPrefixes.add(rId);
            if (isSafePartnerId(pId)) projPrefixes.add(pId);
        }

        Map<Id, Task> taskById = new Map<Id, Task>();
        Map<String, Task> taskByKey = new Map<String, Task>();
        if (!taskIds.isEmpty() || !reqPrefixes.isEmpty()) {
            List<String> taskWhere = new List<String>();
            if (!taskIds.isEmpty()) {
                taskWhere.add('Id IN :taskIds');
            }
            for (String rKey : reqPrefixes) {
                taskWhere.add('Subject LIKE \'[' + String.escapeSingleQuotes(rKey) + ']%\'');
            }
            String taskSoql = 'SELECT Id, Subject, Status, Description, WhatId, Owner.Name, LastModifiedDate FROM Task WHERE ('
                + String.join(taskWhere, ' OR ')
                + ') WITH USER_MODE';
            for (Task t : Database.query(taskSoql)) {
                taskById.put(t.Id, t);
                String k = extractBracketKey(t.Subject);
                if (String.isNotBlank(k) && !taskByKey.containsKey(k)) {
                    taskByKey.put(k, t);
                }
                if (t.WhatId != null && t.WhatId.getSObjectType() == Opportunity.SObjectType) {
                    oppIds.add(t.WhatId);
                }
            }
        }

        Map<Id, Opportunity> oppById = new Map<Id, Opportunity>();
        Map<String, Opportunity> oppByKey = new Map<String, Opportunity>();
        if (!oppIds.isEmpty() || !projPrefixes.isEmpty()) {
            List<String> oppWhere = new List<String>();
            if (!oppIds.isEmpty()) {
                oppWhere.add('Id IN :oppIds');
            }
            for (String pKey : projPrefixes) {
                oppWhere.add('Name LIKE \'[' + String.escapeSingleQuotes(pKey) + ']%\'');
            }
            String oppSoql = 'SELECT Id, Name, StageName, Amount, CloseDate, LastModifiedDate FROM Opportunity WHERE ('
                + String.join(oppWhere, ' OR ')
                + ') WITH USER_MODE';
            for (Opportunity o : Database.query(oppSoql)) {
                oppById.put(o.Id, o);
                String k = extractBracketKey(o.Name);
                if (String.isNotBlank(k) && !oppByKey.containsKey(k)) {
                    oppByKey.put(k, o);
                }
            }
        }

        for (Map<String, Object> item : items) {
            String rId = stringOrEmpty(item.get('request_id'));
            String pId = stringOrEmpty(item.get('project_id'));
            Id linkedTaskId = toValidIdOrNull(item.get('sf_request_id'));
            Id linkedOppId = toValidIdOrNull(item.get('sf_opportunity_id'));

            Task sfTask = linkedTaskId != null ? taskById.get(linkedTaskId) : null;
            if (sfTask == null && String.isNotBlank(rId)) {
                sfTask = taskByKey.get(rId);
            }
            Opportunity sfOpp = (sfTask != null && sfTask.WhatId != null) ? oppById.get(sfTask.WhatId) : null;
            if (sfOpp == null && linkedOppId != null) {
                sfOpp = oppById.get(linkedOppId);
            }
            if (sfOpp == null && String.isNotBlank(pId)) {
                sfOpp = oppByKey.get(pId);
            }

            if (sfOpp != null) {
                item.put('sf_opportunity_id', sfOpp.Id);
                item.put('sf_opportunity_url', lightningUrl('Opportunity', sfOpp.Id));
                item.put('sf_opp_stage', sfOpp.StageName);
                item.put('sf_opp_amount', sfOpp.Amount);
            }
            if (sfTask != null) {
                item.put('sf_request_id', sfTask.Id);
                item.put('sf_task_url', lightningUrl('Task', sfTask.Id));
                item.put('sf_task_status', sfTask.Status);

                String ociStatus = stringOrEmpty(item.get('status')).toUpperCase();
                if (ociStatus == 'OPEN' || ociStatus == 'IN_REVIEW') {
                    if (sfTask.Status == 'Completed') {
                        item.put('status', 'CONFIRMED');
                        item.put('sync_status', 'SYNCED');
                    } else if (sfTask.Status == 'In Progress') {
                        item.put('status', 'IN_REVIEW');
                        item.put('sync_status', 'SYNCED');
                    } else if (sfTask.Status == 'Waiting on someone else') {
                        item.put('status', 'COUNTER_OFFERED');
                        item.put('sync_status', 'SYNCED');
                    }
                }
            }

            if (sfTask != null || sfOpp != null) {
                Map<String, Object> sfUpdate = new Map<String, Object>{
                    'taskStatus' => sfTask != null ? sfTask.Status : null,
                    'taskDescription' => sfTask != null ? sfTask.Description : null,
                    'taskOwner' => (sfTask != null && sfTask.Owner != null) ? sfTask.Owner.Name : null,
                    'oppStage' => sfOpp != null ? sfOpp.StageName : null,
                    'oppAmount' => sfOpp != null ? sfOpp.Amount : null,
                    'oppCloseDate' => (sfOpp != null && sfOpp.CloseDate != null) ? String.valueOf(sfOpp.CloseDate) : null
                };
                item.put('sf_sales_cloud_update', sfUpdate);
            }
        }

        writeJson(200, bodyMap);
    }

    // Unified Demo Reset: Callout OCI reset FIRST, then clean up UC7 demo Tasks & Opportunities in Sales Cloud
    private static void handlePartnerDemoResetWithSalesCloudCleanup(Map<String, Object> payload) {
        String sfUser = getAuthoritativeSfUser();

        HttpRequest req = new HttpRequest();
        req.setEndpoint(NAMED_CREDENTIAL + '/uc7/partner/demo/reset');
        req.setMethod('POST');
        req.setHeader('Content-Type', 'application/json');
        req.setHeader('Accept', 'application/json');
        req.setHeader('X-Salesforce-User', sfUser);
        req.setHeader('X-Salesforce-Org-Id', UserInfo.getOrganizationId());
        req.setTimeout(30000);
        req.setBody(JSON.serialize(payload != null ? payload : new Map<String, Object>()));

        HttpResponse resp;
        try {
            resp = new Http().send(req);
        } catch (System.CalloutException e) {
            writeJson(502, new Map<String, Object>{ 'error' => e.getMessage(), 'code' => 'CALLOUT_ERROR' });
            return;
        }
        if (resp.getStatusCode() < 200 || resp.getStatusCode() >= 300) {
            writeRawJson(resp.getStatusCode(), resp.getBody());
            return;
        }

        Map<String, Object> outMap = new Map<String, Object>{ 'reset' => true };
        try {
            Object parsed = String.isBlank(resp.getBody()) ? null : JSON.deserializeUntyped(resp.getBody());
            if (parsed instanceof Map<String, Object>) {
                outMap = (Map<String, Object>) parsed;
            }
        } catch (Exception e) {
            outMap.put('rawBody', resp.getBody());
        }

        Integer deletedTasks = 0;
        Integer deletedOpps = 0;
        try {
            List<Task> uc7Tasks = [
                SELECT Id
                FROM Task
                WHERE Subject LIKE '[REQ-%' OR Subject LIKE '%[UC7-%'
            ];
            if (!uc7Tasks.isEmpty()) {
                delete uc7Tasks;
                deletedTasks = uc7Tasks.size();
            }

            List<Opportunity> uc7Opps = [
                SELECT Id
                FROM Opportunity
                WHERE Name LIKE '[PRJ-%' OR Name LIKE '%[UC7]%'
            ];
            if (!uc7Opps.isEmpty()) {
                delete uc7Opps;
                deletedOpps = uc7Opps.size();
            }
        } catch (Exception dmlEx) {
            outMap.put('sf_cleanup_warning', dmlEx.getMessage());
        }

        outMap.put('sf_deleted_tasks', deletedTasks);
        outMap.put('sf_deleted_opportunities', deletedOpps);
        writeJson(resp.getStatusCode(), outMap);
    }

    // Partner -> Sales Cloud Outbound Path (Callout-before-DML + single Queueable /link-sf)
    private static void handlePartnerCreateRequestWithSalesCloudSync(Map<String, Object> payload) {
        String sfUser = getAuthoritativeSfUser();
        String endpoint = appendPersonaQuery('/uc7/partner/requests');

        // 1. Callout FIRST to persist partner request in backend DB
        HttpRequest req = new HttpRequest();
        req.setEndpoint(NAMED_CREDENTIAL + endpoint);
        req.setMethod('POST');
        req.setHeader('Content-Type', 'application/json');
        req.setHeader('Accept', 'application/json');
        req.setHeader('X-Salesforce-User', sfUser);
        req.setTimeout(30000);
        req.setBody(JSON.serialize(payload != null ? payload : new Map<String, Object>()));

        HttpResponse resp;
        try {
            resp = new Http().send(req);
        } catch (System.CalloutException e) {
            writeJson(502, new Map<String, Object>{ 'error' => e.getMessage(), 'code' => 'CALLOUT_ERROR' });
            return;
        }
        if (resp.getStatusCode() < 200 || resp.getStatusCode() >= 300) {
            writeRawJson(resp.getStatusCode(), resp.getBody());
            return;
        }

        Map<String, Object> createdReq;
        try {
            Object parsed = JSON.deserializeUntyped(resp.getBody());
            if (!(parsed instanceof Map<String, Object>)) {
                writeRawJson(resp.getStatusCode(), resp.getBody());
                return;
            }
            createdReq = (Map<String, Object>) parsed;
        } catch (Exception e) {
            writeRawJson(resp.getStatusCode(), resp.getBody());
            return;
        }

        String requestId = stringOrEmpty(createdReq.get('request_id'));
        String projectId = stringOrEmpty(createdReq.get('project_id'));
        if (!isSafePartnerId(requestId) || !isSafePartnerId(projectId)) {
            writeJson(resp.getStatusCode(), createdReq);
            return;
        }

        try {
            // 2. Dedup or create standard Sales Cloud Opportunity
            Opportunity targetOpp = null;
            Id existingOppId = toValidIdOrNull(createdReq.get('sf_opportunity_id'));
            if (existingOppId != null) {
                List<Opportunity> oppById = [SELECT Id, Name, StageName, Amount, CloseDate FROM Opportunity WHERE Id = :existingOppId WITH USER_MODE LIMIT 1];
                if (!oppById.isEmpty()) {
                    targetOpp = oppById[0];
                }
            }
            if (targetOpp == null) {
                String oppPrefix = '[' + projectId + ']%';
                List<Opportunity> oppByPrefix = [SELECT Id, Name, StageName, Amount, CloseDate FROM Opportunity WHERE Name LIKE :oppPrefix WITH USER_MODE LIMIT 1];
                if (!oppByPrefix.isEmpty()) {
                    targetOpp = oppByPrefix[0];
                }
            }
            if (targetOpp == null) {
                String projName = stringOrEmpty(createdReq.get('project_name'));
                String companyName = stringOrEmpty(createdReq.get('company_name'));
                Decimal refTotal = toDecimalOrNull(createdReq.get('reference_total_usd'));
                targetOpp = new Opportunity(
                    Name = ('[' + projectId + '][UC7] ' + (String.isNotBlank(projName) ? projName : projectId)).left(120),
                    AccountId = resolveSingleAccountId(createdReq.get('sf_account_id'), companyName),
                    StageName = 'Proposal/Price Quote',
                    CloseDate = parseCloseDateOrDefault(createdReq.get('target_trim_out_date')),
                    Amount = (refTotal != null && refTotal > 0) ? refTotal : null,
                    Description = ('Partner: ' + companyName + ' | Jobsite ZIP: ' + stringOrEmpty(createdReq.get('jobsite_zip'))).left(32000)
                );
                Database.insert(targetOpp, AccessLevel.USER_MODE);
            }

            // 3. Dedup or create standard Sales Cloud Task linked to Opportunity
            Task targetTask = null;
            Id existingTaskId = toValidIdOrNull(createdReq.get('sf_request_id'));
            if (existingTaskId != null) {
                List<Task> taskById = [SELECT Id, Subject, Status, WhatId FROM Task WHERE Id = :existingTaskId WITH USER_MODE LIMIT 1];
                if (!taskById.isEmpty()) {
                    targetTask = taskById[0];
                }
            }
            if (targetTask == null) {
                String taskPrefix = '[' + requestId + ']%';
                List<Task> taskByPrefix = [SELECT Id, Subject, Status, WhatId FROM Task WHERE Subject LIKE :taskPrefix WITH USER_MODE LIMIT 1];
                if (!taskByPrefix.isEmpty()) {
                    targetTask = taskByPrefix[0];
                }
            }
            if (targetTask == null) {
                targetTask = new Task(
                    Subject = buildTaskSubject(createdReq),
                    WhatId = targetOpp.Id,
                    Status = 'Not Started',
                    Priority = 'Normal',
                    Description = buildTaskDescription(createdReq)
                );
                Database.insert(targetTask, AccessLevel.USER_MODE);
            }

            // 4. Separate Queueable(AllowsCallouts) records sf_opportunity_id / sf_request_id back to OCI
            System.enqueueJob(
                new Uc7PartnerLinkQueueable(
                    new List<Uc7PartnerLinkQueueable.LinkPayload>{
                        new Uc7PartnerLinkQueueable.LinkPayload(requestId, targetOpp.Id, targetTask.Id)
                    },
                    sfUser
                )
            );

            createdReq.put('sf_opportunity_id', targetOpp.Id);
            createdReq.put('sf_request_id', targetTask.Id);
            createdReq.put('sf_opportunity_url', lightningUrl('Opportunity', targetOpp.Id));
            createdReq.put('sf_task_url', lightningUrl('Task', targetTask.Id));
            createdReq.put('sf_task_status', targetTask.Status);
            createdReq.put('sf_opp_stage', targetOpp.StageName);
        } catch (Exception dmlEx) {
            createdReq.put('sf_sync_warning', dmlEx.getMessage());
        }

        writeJson(resp.getStatusCode(), createdReq);
    }

    @HttpGet
    global static void handleGet() {
        String subPath = extractSubPath();
        String subPathLower = subPath.toLowerCase();

        if (subPathLower == 'health') {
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

        if (subPathLower == 'crm') {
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

        // Strict Method + Path Allowlist for Partner Portal GET routes
        if (subPathLower == 'partner/me') {
            forwardPartnerCall('GET', appendPersonaQuery('/uc7/partner/me'), null);
            return;
        }
        if (subPathLower == 'partner/projects') {
            forwardPartnerCall('GET', appendPersonaQuery('/uc7/partner/projects'), null);
            return;
        }
        if (subPathLower.startsWith('partner/projects/')) {
            String remainder = subPath.substring('partner/projects/'.length());
            List<String> parts = remainder.split('/');
            if (parts.size() == 1 && isSafePartnerId(parts[0])) {
                handlePartnerGetProjectEnriched(parts[0]);
                return;
            }
            if (parts.size() == 2 && isSafePartnerId(parts[0]) && parts[1].toLowerCase() == 'submittal-audit') {
                forwardPartnerCall(
                    'GET',
                    appendPersonaQuery('/uc7/partner/projects/' + EncodingUtil.urlEncode(parts[0], 'UTF-8') + '/submittal-audit'),
                    null
                );
                return;
            }
            writeJson(400, new Map<String, Object>{ 'error' => 'Invalid project route or ID format' });
            return;
        }
        if (subPathLower == 'partner/requests') {
            handlePartnerListRequestsWithSalesCloudMerge();
            return;
        }

        writeJson(404, new Map<String, Object>{ 'error' => 'Unsupported GET route: ' + subPath });
    }

    @HttpPost
    global static void handlePost() {
        String subPath = extractSubPath();
        String subPathLower = subPath.toLowerCase();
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

        if (subPathLower == 'stream-token') {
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
        if (subPathLower == 'turn') {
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

        if (subPathLower == 'crm/opportunity') {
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

        // Strict Method + Path Allowlist for Partner Portal POST routes
        if (subPathLower == 'partner/demo/reset') {
            handlePartnerDemoResetWithSalesCloudCleanup(payload);
            return;
        }
        if (subPathLower == 'partner/projects') {
            forwardPartnerCall('POST', appendPersonaQuery('/uc7/partner/projects'), payload);
            return;
        }
        if (subPathLower == 'partner/projects/promote') {
            forwardPartnerCall('POST', appendPersonaQuery('/uc7/partner/projects/promote'), payload);
            return;
        }
        if (subPathLower.startsWith('partner/projects/')) {
            String remainder = subPath.substring('partner/projects/'.length());
            List<String> parts = remainder.split('/');
            if (parts.size() == 2 && isSafePartnerId(parts[0]) && parts[1].toLowerCase() == 'revisions') {
                forwardPartnerCall(
                    'POST',
                    appendPersonaQuery('/uc7/partner/projects/' + EncodingUtil.urlEncode(parts[0], 'UTF-8') + '/revisions'),
                    payload
                );
                return;
            }
            if (parts.size() == 2 && isSafePartnerId(parts[0]) && parts[1].toLowerCase() == 'metadata') {
                forwardPartnerCall(
                    'PATCH',
                    appendPersonaQuery('/uc7/partner/projects/' + EncodingUtil.urlEncode(parts[0], 'UTF-8')),
                    payload
                );
                return;
            }
            writeJson(400, new Map<String, Object>{ 'error' => 'Invalid project POST route or ID format' });
            return;
        }
        if (subPathLower == 'partner/eol-substitutes') {
            forwardPartnerCall('POST', appendPersonaQuery('/uc7/partner/eol-substitutes'), payload);
            return;
        }
        if (subPathLower == 'partner/requests') {
            handlePartnerCreateRequestWithSalesCloudSync(payload);
            return;
        }

        writeJson(404, new Map<String, Object>{ 'error' => 'Unsupported POST route: ' + subPath });
    }

    @HttpPatch
    global static void handlePatch() {
        String subPath = extractSubPath();
        String subPathLower = subPath.toLowerCase();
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

        if (subPathLower.startsWith('partner/projects/')) {
            String remainder = subPath.substring('partner/projects/'.length());
            List<String> parts = remainder.split('/');
            if (parts.size() == 1 && isSafePartnerId(parts[0])) {
                forwardPartnerCall(
                    'PATCH',
                    appendPersonaQuery('/uc7/partner/projects/' + EncodingUtil.urlEncode(parts[0], 'UTF-8')),
                    payload
                );
                return;
            }
            writeJson(400, new Map<String, Object>{ 'error' => 'Invalid project PATCH ID format' });
            return;
        }

        writeJson(404, new Map<String, Object>{ 'error' => 'Unsupported PATCH route: ' + subPath });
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
