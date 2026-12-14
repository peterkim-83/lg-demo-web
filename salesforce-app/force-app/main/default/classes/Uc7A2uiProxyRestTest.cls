@IsTest
private class Uc7A2uiProxyRestTest {
    private class MockHttp implements HttpCalloutMock {
        public Integer statusCode;
        public String body;
        public Boolean throwCalloutException = false;
        public String lastMethod;
        public String lastEndpoint;
        public String lastBody;
        public String lastSfUserHeader;
        public String lastSfOrgIdHeader;
        public List<String> endpoints = new List<String>();
        public List<String> methods = new List<String>();
        public List<String> bodies = new List<String>();
        public List<String> sfUsers = new List<String>();
        public Map<String, Integer> statusByContains = new Map<String, Integer>();
        public Map<String, String> bodyByContains = new Map<String, String>();

        public MockHttp(Integer statusCode, String body) {
            this.statusCode = statusCode;
            this.body = body;
        }

        public HTTPResponse respond(HTTPRequest req) {
            this.lastMethod = req.getMethod();
            this.lastEndpoint = req.getEndpoint();
            this.lastBody = req.getBody();
            this.lastSfUserHeader = req.getHeader('X-Salesforce-User');
            this.lastSfOrgIdHeader = req.getHeader('X-Salesforce-Org-Id');
            this.endpoints.add(this.lastEndpoint);
            this.methods.add(this.lastMethod);
            this.bodies.add(this.lastBody);
            this.sfUsers.add(this.lastSfUserHeader);
            if (this.throwCalloutException) {
                throw new System.CalloutException('Missing ApiKey parameter');
            }
            Integer code = this.statusCode;
            String respBody = this.body;
            for (String key : this.bodyByContains.keySet()) {
                if (this.lastEndpoint != null && this.lastEndpoint.contains(key)) {
                    respBody = this.bodyByContains.get(key);
                    code = this.statusByContains.containsKey(key) ? this.statusByContains.get(key) : 200;
                    break;
                }
            }
            HttpResponse res = new HttpResponse();
            res.setStatusCode(code);
            res.setHeader('Content-Type', 'application/json');
            res.setBody(respBody);
            return res;
        }
    }

    private static void setupRestContext(String method, String uri, String body) {
        RestRequest req = new RestRequest();
        req.httpMethod = method;
        req.requestURI = uri;
        if (body != null) {
            req.requestBody = Blob.valueOf(body);
        }
        RestContext.request = req;
        RestContext.response = new RestResponse();
    }

    @IsTest
    static void testGetHealthSuccess() {
        MockHttp mock = new MockHttp(200, '{"status":"ok","serviceAuthConfigured":true,"decisionModel":"Decision-1"}');
        Test.setMock(HttpCalloutMock.class, mock);
        setupRestContext('GET', '/services/apexrest/uc7/a2ui/health', null);

        Test.startTest();
        Uc7A2uiProxyRest.handleGet();
        Test.stopTest();

        System.assertEquals(200, RestContext.response.statusCode);
        Map<String, Object> parsed = (Map<String, Object>) JSON.deserializeUntyped(RestContext.response.responseBody.toString());
        System.assertEquals('ok', parsed.get('status'));
        System.assertEquals(true, parsed.get('serviceAuthConfigured'));
        System.assertEquals('UC7_OCI_FastAPI', parsed.get('namedCredential'));
        System.assertEquals(UserInfo.getUserName(), parsed.get('salesforceUser'));
    }

    @IsTest
    static void testGetHealthCalloutError() {
        MockHttp mock = new MockHttp(500, '');
        mock.throwCalloutException = true;
        Test.setMock(HttpCalloutMock.class, mock);
        setupRestContext('GET', '/services/apexrest/uc7/a2ui/health', null);

        Test.startTest();
        Uc7A2uiProxyRest.handleGet();
        Test.stopTest();

        System.assertEquals(200, RestContext.response.statusCode);
        Map<String, Object> parsed = (Map<String, Object>) JSON.deserializeUntyped(RestContext.response.responseBody.toString());
        System.assertEquals('credential_pending', parsed.get('status'));
        System.assertEquals(false, parsed.get('serviceAuthConfigured'));
    }

    @IsTest
    static void testPostTurnSuccessForcesNonStream() {
        MockHttp mock = new MockHttp(200, '{"session_id":"uc7_test1","stage":"discover","reply":"Matched","a2ui_messages":[]}');
        Test.setMock(HttpCalloutMock.class, mock);
        setupRestContext('POST', '/services/apexrest/uc7/a2ui/turn', '{"message":"Need 30-inch induction range","stream":true}');

        Test.startTest();
        Uc7A2uiProxyRest.handlePost();
        Test.stopTest();

        System.assertEquals(200, RestContext.response.statusCode);
        Map<String, Object> sent = (Map<String, Object>) JSON.deserializeUntyped(mock.lastBody);
        System.assertEquals(false, sent.get('stream'));
        System.assertEquals(UserInfo.getUserName(), mock.lastSfUserHeader);
        System.assert(mock.lastEndpoint.endsWith('/uc7/a2ui/turn'));
    }

    @IsTest
    static void testDeleteSessionValidAndInvalid() {
        MockHttp mock = new MockHttp(200, '{"deleted":true,"session_id":"uc7_abc_123"}');
        Test.setMock(HttpCalloutMock.class, mock);

        setupRestContext('DELETE', '/services/apexrest/uc7/a2ui/sessions/uc7_abc_123', null);
        Test.startTest();
        Uc7A2uiProxyRest.handleDelete();
        System.assertEquals(200, RestContext.response.statusCode);
        System.assertEquals('DELETE', mock.lastMethod);

        setupRestContext('DELETE', '/services/apexrest/uc7/a2ui/sessions/../bad', null);
        Uc7A2uiProxyRest.handleDelete();
        Test.stopTest();
        System.assertEquals(400, RestContext.response.statusCode);
    }

    @IsTest
    static void testGetCrmAndCreateOpportunity() {
        Account acc = new Account(Name = 'Grand Hospitality Test', Industry = 'Hospitality', BillingCity = 'Chicago', BillingState = 'IL');
        insert acc;

        setupRestContext('GET', '/services/apexrest/uc7/a2ui/crm', null);
        Test.startTest();
        Uc7A2uiProxyRest.handleGet();
        System.assertEquals(200, RestContext.response.statusCode);
        Map<String, Object> crmRes = (Map<String, Object>) JSON.deserializeUntyped(RestContext.response.responseBody.toString());
        List<Object> accts = (List<Object>) crmRes.get('accounts');
        System.assert(accts.size() > 0);

        String oppReq = JSON.serialize(new Map<String, Object>{
            'name' => 'LG B2B Spec - Grand Hospitality Test',
            'accountId' => acc.Id,
            'amount' => 42500,
            'stageName' => 'Proposal/Price Quote',
            'closeDate' => '2026-12-31',
            'description' => '20x LRSXC2306S + 20x DLHC1455W'
        });
        setupRestContext('POST', '/services/apexrest/uc7/a2ui/crm/opportunity', oppReq);
        Uc7A2uiProxyRest.handlePost();
        System.assertEquals(201, RestContext.response.statusCode);
        Map<String, Object> oppRes = (Map<String, Object>) JSON.deserializeUntyped(RestContext.response.responseBody.toString());
        System.assertEquals(true, oppRes.get('created'));

        Id createdId = (Id) String.valueOf(oppRes.get('id'));
        String oppUrl = String.valueOf(oppRes.get('url'));
        System.assert(oppUrl.startsWith('https://'), 'Expected absolute org domain URL, got: ' + oppUrl);
        System.assert(oppUrl.endsWith('/lightning/r/Opportunity/' + createdId + '/view'));
        Opportunity inserted = [SELECT Name, AccountId, Amount, StageName, Description FROM Opportunity WHERE Id = :createdId];
        System.assertEquals(acc.Id, inserted.AccountId);
        System.assertEquals(42500, inserted.Amount);
        System.assertEquals('Proposal/Price Quote', inserted.StageName);

        setupRestContext('POST', '/services/apexrest/uc7/a2ui/crm/opportunity', '{"amount":1000}');
        Uc7A2uiProxyRest.handlePost();
        Test.stopTest();
        System.assertEquals(400, RestContext.response.statusCode);
    }

    @IsTest
    static void testPostStreamTokenSuccess() {
        MockHttp mock = new MockHttp(
            200,
            '{"token":"uc7sf.abc.sig","expiresAt":1899999999,"ttlSeconds":600,"scope":"uc7:turn:stream","ociBaseUrl":"https://api.peter-n8n.duckdns.org"}'
        );
        Test.setMock(HttpCalloutMock.class, mock);
        setupRestContext('POST', '/services/apexrest/uc7/a2ui/stream-token', '{}');

        Test.startTest();
        Uc7A2uiProxyRest.handlePost();
        Test.stopTest();

        System.assertEquals(200, RestContext.response.statusCode);
        System.assertEquals('POST', mock.lastMethod);
        System.assert(mock.lastEndpoint.endsWith('/uc7/a2ui/auth/stream-token'));
        System.assertEquals(UserInfo.getUserName(), mock.lastSfUserHeader);
        System.assertEquals(UserInfo.getOrganizationId(), mock.lastSfOrgIdHeader);
        Map<String, Object> parsed = (Map<String, Object>) JSON.deserializeUntyped(RestContext.response.responseBody.toString());
        System.assertEquals('uc7sf.abc.sig', parsed.get('token'));
        System.assertEquals('uc7:turn:stream', parsed.get('scope'));
    }

    @IsTest
    static void testPostStreamTokenCalloutError() {
        MockHttp mock = new MockHttp(500, '');
        mock.throwCalloutException = true;
        Test.setMock(HttpCalloutMock.class, mock);
        setupRestContext('POST', '/services/apexrest/uc7/a2ui/stream-token', '{}');

        Test.startTest();
        Uc7A2uiProxyRest.handlePost();
        Test.stopTest();

        System.assertEquals(502, RestContext.response.statusCode);
        Map<String, Object> parsed = (Map<String, Object>) JSON.deserializeUntyped(RestContext.response.responseBody.toString());
        System.assertEquals('CALLOUT_ERROR', parsed.get('code'));
    }

    private static String expectedAuthoritativeUser() {
        return String.isNotBlank(UserInfo.getUserEmail()) ? UserInfo.getUserEmail() : UserInfo.getUserName();
    }

    @IsTest
    static void testPartnerCreateRequestCreatesOppAndTaskAndEnqueuesLink() {
        Account matchedAcc = new Account(Name = 'Summit Ridge Multifamily LLC');
        insert matchedAcc;

        String createdJson = JSON.serialize(new Map<String, Object>{
            'request_id' => 'REQ-2026-9101',
            'project_id' => 'PRJ-TEST-9101',
            'quote_revision_id' => 'REV-PRJ-TEST-9101-1',
            'request_type' => 'SPA',
            'status' => 'OPEN',
            'sync_status' => 'PENDING_SF',
            'project_name' => 'Austin Barton Creek Phase II',
            'company_name' => 'Summit Ridge Multifamily LLC',
            'sf_account_id' => '001000000000000AAA',
            'jobsite_zip' => '78704',
            'target_trim_out_date' => null,
            'reference_total_usd' => 264491.99,
            'subject' => '[REQ-2026-9101][UC7-SPA] Austin Barton Creek Phase II — 15% Tier Lock',
            'buyer_payload' => new Map<String, Object>{ 'summary' => '15% Tier Lock' }
        });

        MockHttp mock = new MockHttp(201, createdJson);
        mock.bodyByContains.put('/uc7/partner/requests', createdJson);
        mock.statusByContains.put('/uc7/partner/requests', 201);
        mock.bodyByContains.put('/link-sf', '{"sync_status":"SYNCED"}');
        mock.statusByContains.put('/link-sf', 200);
        Test.setMock(HttpCalloutMock.class, mock);
        setupRestContext(
            'POST',
            '/services/apexrest/uc7/a2ui/partner/requests?persona=builder_vp',
            '{"project_id":"PRJ-TEST-9101","request_type":"SPA","summary":"15% Tier Lock"}'
        );

        Test.startTest();
        Uc7A2uiProxyRest.handlePost();
        Integer enqueuedJobs = Limits.getQueueableJobs();
        Test.stopTest();

        System.assertEquals(201, RestContext.response.statusCode);
        System.assertEquals(1, enqueuedJobs);
        System.assertEquals(1, Uc7PartnerLinkQueueable.lastExecutedBatchSize);
        System.assertEquals(1, Uc7PartnerLinkQueueable.lastSuccessCount);
        System.assert(mock.endpoints[0].endsWith('/uc7/partner/requests?persona=builder_vp'));
        System.assertEquals(expectedAuthoritativeUser(), mock.sfUsers[0]);

        Opportunity createdOpp = [SELECT Id, Name, AccountId, StageName, Amount, CloseDate FROM Opportunity WHERE Name LIKE '[PRJ-TEST-9101]%' LIMIT 1];
        System.assertEquals(matchedAcc.Id, createdOpp.AccountId);
        System.assertEquals('Proposal/Price Quote', createdOpp.StageName);
        System.assertEquals(264491.99, createdOpp.Amount);
        System.assertEquals(Date.today().addDays(90), createdOpp.CloseDate);

        Task createdTask = [SELECT Id, Subject, WhatId, Status, Description FROM Task WHERE Subject LIKE '[REQ-2026-9101]%' LIMIT 1];
        System.assertEquals(createdOpp.Id, createdTask.WhatId);
        System.assertEquals('Not Started', createdTask.Status);
        System.assert(createdTask.Description.contains('REQ-2026-9101'));

        Map<String, Object> respMap = (Map<String, Object>) JSON.deserializeUntyped(RestContext.response.responseBody.toString());
        System.assertEquals(createdOpp.Id, String.valueOf(respMap.get('sf_opportunity_id')));
        System.assertEquals(createdTask.Id, String.valueOf(respMap.get('sf_request_id')));
    }

    @IsTest
    static void testPartnerCreateRequestDedupReusesExistingRecords() {
        Opportunity existingOpp = new Opportunity(
            Name = '[PRJ-DEDUP-2][UC7] Existing Project',
            StageName = 'Proposal/Price Quote',
            CloseDate = Date.today().addDays(40),
            Amount = 150000
        );
        insert existingOpp;
        Task existingTask = new Task(
            Subject = '[REQ-2026-9202][UC7-TECH] Existing Project',
            WhatId = existingOpp.Id,
            Status = 'In Progress'
        );
        insert existingTask;

        String createdJson = JSON.serialize(new Map<String, Object>{
            'request_id' => 'REQ-2026-9202',
            'project_id' => 'PRJ-DEDUP-2',
            'quote_revision_id' => 'REV-PRJ-DEDUP-2-1',
            'request_type' => 'TECH',
            'status' => 'OPEN',
            'project_name' => 'Existing Project'
        });
        MockHttp mock = new MockHttp(201, createdJson);
        mock.bodyByContains.put('/link-sf', '{"sync_status":"SYNCED"}');
        mock.statusByContains.put('/link-sf', 200);
        Test.setMock(HttpCalloutMock.class, mock);
        setupRestContext('POST', '/services/apexrest/uc7/a2ui/partner/requests', '{"project_id":"PRJ-DEDUP-2","request_type":"TECH"}');

        Test.startTest();
        Uc7A2uiProxyRest.handlePost();
        Test.stopTest();

        System.assertEquals(201, RestContext.response.statusCode);
        System.assertEquals(1, [SELECT COUNT() FROM Opportunity WHERE Name LIKE '[PRJ-DEDUP-2]%']);
        System.assertEquals(1, [SELECT COUNT() FROM Task WHERE Subject LIKE '[REQ-2026-9202]%']);
    }

    @IsTest
    static void testPartnerCreateRequestOciFailurePerformsZeroDml() {
        MockHttp mock = new MockHttp(422, '{"detail":"Invalid SKU"}');
        Test.setMock(HttpCalloutMock.class, mock);
        setupRestContext('POST', '/services/apexrest/uc7/a2ui/partner/requests', '{"project_id":"PRJ-BAD","request_type":"SPA"}');

        Test.startTest();
        Uc7A2uiProxyRest.handlePost();
        Integer dmls = Limits.getDmlStatements();
        Test.stopTest();

        System.assertEquals(422, RestContext.response.statusCode);
        System.assertEquals(0, dmls);
    }

    @IsTest
    static void testPartnerListRequestsMergesLiveSalesCloudUpdates() {
        Opportunity opp = new Opportunity(
            Name = '[PRJ-RET-1][UC7] Dallas Tower',
            StageName = 'Negotiation/Review',
            CloseDate = Date.today().addDays(45),
            Amount = 140847.57
        );
        insert opp;
        Task sfTask = new Task(
            Subject = '[REQ-2026-RET1][UC7-SPA] Dallas Tower',
            WhatId = opp.Id,
            Status = 'Completed',
            Description = 'Approved 15% SPA tier in Sales Cloud.'
        );
        insert sfTask;

        Opportunity opp2 = new Opportunity(
            Name = '[PRJ-RET-2][UC7] Harborview Suites',
            StageName = 'Proposal/Price Quote',
            CloseDate = Date.today().addDays(30),
            Amount = 65000
        );
        insert opp2;
        Task t2 = new Task(
            Subject = '[REQ-2026-RET2][UC7-EOL] Harborview Suites',
            WhatId = opp2.Id,
            Status = 'Waiting on someone else',
            Description = 'Proposed counter-offer ETA.'
        );
        insert t2;

        String listJson = JSON.serialize(new Map<String, Object>{
            'requests' => new List<Object>{
                new Map<String, Object>{
                    'request_id' => 'REQ-2026-RET1',
                    'project_id' => 'PRJ-RET-1',
                    'quote_revision_id' => 'REV-PRJ-RET-1-1',
                    'request_type' => 'SPA',
                    'status' => 'OPEN',
                    'sync_status' => 'PENDING_SF',
                    'sf_opportunity_id' => opp.Id,
                    'sf_request_id' => sfTask.Id
                },
                new Map<String, Object>{
                    'request_id' => 'REQ-2026-RET2',
                    'project_id' => 'PRJ-RET-2',
                    'quote_revision_id' => 'REV-PRJ-RET-2-1',
                    'request_type' => 'EOL',
                    'status' => 'OPEN',
                    'sync_status' => 'PENDING_SF'
                }
            }
        });

        MockHttp mock = new MockHttp(200, listJson);
        Test.setMock(HttpCalloutMock.class, mock);
        setupRestContext('GET', '/services/apexrest/uc7/a2ui/partner/requests?persona=contract_dist', null);

        Test.startTest();
        Uc7A2uiProxyRest.handleGet();
        Integer dmls = Limits.getDmlStatements();
        Test.stopTest();

        System.assertEquals(200, RestContext.response.statusCode);
        System.assertEquals(0, dmls);
        System.assert(mock.lastEndpoint.endsWith('/uc7/partner/requests?persona=contract_dist'));

        Map<String, Object> outMap = (Map<String, Object>) JSON.deserializeUntyped(RestContext.response.responseBody.toString());
        List<Object> reqs = (List<Object>) outMap.get('requests');
        Map<String, Object> item = (Map<String, Object>) reqs[0];
        System.assertEquals('CONFIRMED', item.get('status'));
        System.assertEquals('SYNCED', item.get('sync_status'));
        System.assertEquals('Negotiation/Review', item.get('sf_opp_stage'));
        Map<String, Object> sfUpdate = (Map<String, Object>) item.get('sf_sales_cloud_update');
        System.assertEquals('Completed', sfUpdate.get('taskStatus'));
        System.assertEquals('Approved 15% SPA tier in Sales Cloud.', sfUpdate.get('taskDescription'));
        System.assertEquals(140847.57, Decimal.valueOf(String.valueOf(sfUpdate.get('oppAmount'))));
        Map<String, Object> item2 = (Map<String, Object>) reqs[1];
        System.assertEquals('COUNTER_OFFERED', item2.get('status'));
        System.assertEquals(opp2.Id, String.valueOf(item2.get('sf_opportunity_id')));
    }

    @IsTest
    static void testPartnerProxyRoutesPersonaAndAllowlist() {
        Opportunity pOpp = new Opportunity(Name = '[PRJ-1][UC7] Detail Test', StageName = 'Proposal/Price Quote', CloseDate = Date.today().addDays(30), Amount = 55000);
        insert pOpp;

        MockHttp mock = new MockHttp(200, '{"project_id":"PRJ-1","ok":true}');
        Test.setMock(HttpCalloutMock.class, mock);

        Test.startTest();
        setupRestContext('GET', '/services/apexrest/uc7/a2ui/partner/me?persona=contract_dist', null);
        Uc7A2uiProxyRest.handleGet();
        System.assertEquals(200, RestContext.response.statusCode);
        System.assert(mock.lastEndpoint.endsWith('/uc7/partner/me?persona=contract_dist'));

        setupRestContext('GET', '/services/apexrest/uc7/a2ui/partner/projects?persona=contract_dist', null);
        Uc7A2uiProxyRest.handleGet();
        System.assertEquals(200, RestContext.response.statusCode);

        setupRestContext('GET', '/services/apexrest/uc7/a2ui/partner/projects/PRJ-1?persona=contract_dist', null);
        Uc7A2uiProxyRest.handleGet();
        System.assertEquals(200, RestContext.response.statusCode);
        Map<String, Object> projRes = (Map<String, Object>) JSON.deserializeUntyped(RestContext.response.responseBody.toString());
        System.assertEquals(pOpp.Id, String.valueOf(projRes.get('sf_opportunity_id')));

        setupRestContext('GET', '/services/apexrest/uc7/a2ui/partner/projects/PRJ-1/submittal-audit?persona=builder_vp', null);
        Uc7A2uiProxyRest.handleGet();
        System.assertEquals(200, RestContext.response.statusCode);
        System.assert(mock.lastEndpoint.endsWith('/uc7/partner/projects/PRJ-1/submittal-audit?persona=builder_vp'));

        setupRestContext('POST', '/services/apexrest/uc7/a2ui/partner/projects?persona=contract_dist', '{"project_name":"New Project"}');
        Uc7A2uiProxyRest.handlePost();
        System.assertEquals(200, RestContext.response.statusCode);

        setupRestContext('POST', '/services/apexrest/uc7/a2ui/partner/projects/promote?persona=contract_dist', '{"selected_skus":["LRFLC2716S"]}');
        Uc7A2uiProxyRest.handlePost();
        System.assertEquals(200, RestContext.response.statusCode);
        System.assert(mock.lastEndpoint.endsWith('/uc7/partner/projects/promote?persona=contract_dist'));

        setupRestContext('POST', '/services/apexrest/uc7/a2ui/partner/projects/PRJ-1/revisions?persona=contract_dist', '{"delivery_tier":"standard"}');
        Uc7A2uiProxyRest.handlePost();
        System.assertEquals(200, RestContext.response.statusCode);

        setupRestContext('POST', '/services/apexrest/uc7/a2ui/partner/eol-substitutes', '{"sku":"LRBWS2404S"}');
        Uc7A2uiProxyRest.handlePost();
        System.assertEquals(200, RestContext.response.statusCode);

        setupRestContext('PATCH', '/services/apexrest/uc7/a2ui/partner/projects/PRJ-1?persona=contract_dist', '{"construction_phase":"Rough-In","jobsite_zip":"92101"}');
        Uc7A2uiProxyRest.handlePatch();
        System.assertEquals(200, RestContext.response.statusCode);
        System.assert(mock.lastEndpoint.endsWith('/uc7/partner/projects/PRJ-1?persona=contract_dist'));
        System.assertEquals('PATCH', mock.lastMethod);

        setupRestContext('POST', '/services/apexrest/uc7/a2ui/partner/projects/PRJ-1/metadata?persona=builder_vp', '{"baba_required":true}');
        Uc7A2uiProxyRest.handlePost();
        System.assertEquals(200, RestContext.response.statusCode);
        System.assert(mock.lastEndpoint.endsWith('/uc7/partner/projects/PRJ-1?persona=builder_vp'));
        System.assertEquals('PATCH', mock.lastMethod);

        setupRestContext('POST', '/services/apexrest/uc7/a2ui/partner/requests', JSON.serialize(new Map<String, Object>{
            'request_id' => 'REQ-2026-COI1',
            'project_id' => 'PRJ-COI-1',
            'quote_revision_id' => 'REV-PRJ-COI-1-1',
            'request_type' => 'COI',
            'project_name' => 'Dock Tower',
            'company_name' => 'Test Co',
            'subject' => '[REQ-2026-COI1][UC7-COI] Dock Tower',
            'logistics_summary_lines' => new List<String>{
                'Total Shipping Weight: 6,480.0 lbs | Total Volume: 1,042.0 ft3 | Boxes: 20',
                'Max Pass-Through Carton: 38.5"W x 72.5"H x 34"D (Shipping Spec)',
                'Logistics Spec Coverage: 2/2 appliance SKUs'
            }
        }));
        mock = new MockHttp(201, JSON.serialize(new Map<String, Object>{
            'request_id' => 'REQ-2026-COI1',
            'project_id' => 'PRJ-COI-1',
            'quote_revision_id' => 'REV-PRJ-COI-1-1',
            'request_type' => 'COI',
            'project_name' => 'Dock Tower',
            'company_name' => 'Test Co',
            'subject' => '[REQ-2026-COI1][UC7-COI] Dock Tower',
            'logistics_summary_lines' => new List<String>{
                'Total Shipping Weight: 6,480.0 lbs | Total Volume: 1,042.0 ft3 | Boxes: 20',
                'Max Pass-Through Carton: 38.5"W x 72.5"H x 34"D (Shipping Spec)',
                'Logistics Spec Coverage: 2/2 appliance SKUs'
            }
        }));
        Test.setMock(HttpCalloutMock.class, mock);
        Uc7A2uiProxyRest.handlePost();
        System.assertEquals(201, RestContext.response.statusCode);
        Task coiTask = [SELECT Description FROM Task WHERE Subject LIKE '[REQ-2026-COI1]%' LIMIT 1];
        System.assert(coiTask.Description.contains('Logistics Summary:'));
        System.assert(coiTask.Description.contains('6,480.0 lbs'));

        setupRestContext('PATCH', '/services/apexrest/uc7/a2ui/partner/unknown', '{}');
        Uc7A2uiProxyRest.handlePatch();
        System.assertEquals(404, RestContext.response.statusCode);

        // Removed Pull-Sync / Confirm routes must return 404
        setupRestContext('GET', '/services/apexrest/uc7/a2ui/partner/queue', null);
        Uc7A2uiProxyRest.handleGet();
        System.assertEquals(404, RestContext.response.statusCode);

        setupRestContext('POST', '/services/apexrest/uc7/a2ui/partner/requests/REQ-1/confirm', '{"decision":"CONFIRMED"}');
        Uc7A2uiProxyRest.handlePost();
        System.assertEquals(404, RestContext.response.statusCode);
        Test.stopTest();
    }

    @IsTest
    static void testPartnerDemoResetDeletesOnlyUc7DemoRecords() {
        Opportunity uc7Opp = new Opportunity(
            Name = '[PRJ-DEMO-BLD-DRAFT][UC7] Austin',
            StageName = 'Prospecting',
            CloseDate = Date.today().addDays(30)
        );
        Opportunity unrelatedOpp = new Opportunity(
            Name = 'Standard Commercial Deal',
            StageName = 'Prospecting',
            CloseDate = Date.today().addDays(30)
        );
        insert new List<Opportunity>{ uc7Opp, unrelatedOpp };

        Task uc7Task = new Task(
            Subject = '[REQ-2026-1001][UC7-SPA] Austin',
            WhatId = uc7Opp.Id,
            Status = 'Not Started'
        );
        Task unrelatedTask = new Task(
            Subject = 'Follow up call',
            WhatId = unrelatedOpp.Id,
            Status = 'Not Started'
        );
        insert new List<Task>{ uc7Task, unrelatedTask };

        MockHttp mock = new MockHttp(200, '{"reset":true,"projects":9}');
        Test.setMock(HttpCalloutMock.class, mock);
        setupRestContext('POST', '/services/apexrest/uc7/a2ui/partner/demo/reset', '{}');

        Test.startTest();
        Uc7A2uiProxyRest.handlePost();
        Test.stopTest();

        System.assertEquals(200, RestContext.response.statusCode);
        System.assert(mock.lastEndpoint.endsWith('/uc7/partner/demo/reset'));
        Map<String, Object> parsed = (Map<String, Object>) JSON.deserializeUntyped(RestContext.response.responseBody.toString());
        System.assertEquals(true, parsed.get('reset'));
        System.assertEquals(1, Integer.valueOf(String.valueOf(parsed.get('sf_deleted_tasks'))));
        System.assertEquals(1, Integer.valueOf(String.valueOf(parsed.get('sf_deleted_opportunities'))));

        System.assertEquals(0, [SELECT COUNT() FROM Task WHERE Id = :uc7Task.Id]);
        System.assertEquals(0, [SELECT COUNT() FROM Opportunity WHERE Id = :uc7Opp.Id]);
        System.assertEquals(1, [SELECT COUNT() FROM Task WHERE Id = :unrelatedTask.Id]);
        System.assertEquals(1, [SELECT COUNT() FROM Opportunity WHERE Id = :unrelatedOpp.Id]);
    }

    @IsTest
    static void testPartnerDemoResetOciFailurePerformsZeroDml() {
        Opportunity uc7Opp = new Opportunity(
            Name = '[PRJ-DEMO-FAIL][UC7] Houston',
            StageName = 'Prospecting',
            CloseDate = Date.today().addDays(30)
        );
        insert uc7Opp;
        Task uc7Task = new Task(
            Subject = '[REQ-2026-9999][UC7-TECH] Houston',
            WhatId = uc7Opp.Id,
            Status = 'Not Started'
        );
        insert uc7Task;

        MockHttp mock = new MockHttp(500, '{"detail":"OCI error"}');
        Test.setMock(HttpCalloutMock.class, mock);
        setupRestContext('POST', '/services/apexrest/uc7/a2ui/partner/demo/reset', '{}');

        Test.startTest();
        Uc7A2uiProxyRest.handlePost();
        Integer dmls = Limits.getDmlStatements();
        Test.stopTest();

        System.assertEquals(500, RestContext.response.statusCode);
        System.assertEquals(0, dmls);
        System.assertEquals(1, [SELECT COUNT() FROM Task WHERE Id = :uc7Task.Id]);
        System.assertEquals(1, [SELECT COUNT() FROM Opportunity WHERE Id = :uc7Opp.Id]);
    }
}
