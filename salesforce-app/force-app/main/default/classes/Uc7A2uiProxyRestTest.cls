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
            if (this.throwCalloutException) {
                throw new System.CalloutException('Missing ApiKey parameter');
            }
            HttpResponse res = new HttpResponse();
            res.setStatusCode(this.statusCode);
            res.setHeader('Content-Type', 'application/json');
            res.setBody(this.body);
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
}
