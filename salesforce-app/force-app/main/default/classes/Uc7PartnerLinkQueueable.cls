public with sharing class Uc7PartnerLinkQueueable implements Queueable, Database.AllowsCallouts {
    private static final String NAMED_CREDENTIAL = 'callout:UC7_OCI_FastAPI';
    private static final Integer MAX_CALLOUTS_PER_BATCH = 90;

    @TestVisible
    private static Integer lastExecutedBatchSize = 0;

    @TestVisible
    private static Integer lastSuccessCount = 0;

    public class LinkPayload {
        public String requestId;
        public String sfOpportunityId;
        public String sfRequestId;

        public LinkPayload(String requestId, String sfOpportunityId, String sfRequestId) {
            this.requestId = requestId;
            this.sfOpportunityId = sfOpportunityId;
            this.sfRequestId = sfRequestId;
        }
    }

    private final List<LinkPayload> items;
    private final String salesforceUser;

    public Uc7PartnerLinkQueueable(List<LinkPayload> items, String salesforceUser) {
        this.items = items != null ? items : new List<LinkPayload>();
        this.salesforceUser = String.isNotBlank(salesforceUser) ? salesforceUser : UserInfo.getUserName();
    }

    public void execute(QueueableContext context) {
        lastExecutedBatchSize = 0;
        lastSuccessCount = 0;
        if (this.items.isEmpty()) {
            return;
        }

        Integer processed = 0;
        Integer succeeded = 0;
        Http client = new Http();

        for (LinkPayload item : this.items) {
            if (processed >= MAX_CALLOUTS_PER_BATCH) {
                break;
            }
            if (
                item == null ||
                String.isBlank(item.requestId) ||
                String.isBlank(item.sfOpportunityId) ||
                String.isBlank(item.sfRequestId)
            ) {
                continue;
            }
            processed++;
            try {
                HttpRequest req = new HttpRequest();
                req.setEndpoint(
                    NAMED_CREDENTIAL +
                    '/uc7/partner/requests/' +
                    EncodingUtil.urlEncode(item.requestId, 'UTF-8') +
                    '/link-sf'
                );
                req.setMethod('POST');
                req.setHeader('Content-Type', 'application/json');
                req.setHeader('Accept', 'application/json');
                req.setHeader('X-Salesforce-User', this.salesforceUser);
                req.setTimeout(15000);
                req.setBody(
                    JSON.serialize(
                        new Map<String, Object>{
                            'sf_opportunity_id' => item.sfOpportunityId,
                            'sf_request_id' => item.sfRequestId
                        }
                    )
                );
                HttpResponse resp = client.send(req);
                if (resp.getStatusCode() >= 200 && resp.getStatusCode() < 300) {
                    succeeded++;
                }
            } catch (Exception e) {
                // Keep transaction alive so remaining requests in this batch still attempt linking.
                System.debug(LoggingLevel.WARN, 'Uc7PartnerLinkQueueable failed for ' + item.requestId + ': ' + e.getMessage());
            }
        }

        lastExecutedBatchSize = processed;
        lastSuccessCount = succeeded;
    }
}
