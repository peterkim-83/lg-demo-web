// Safely clean up only UC7 Partner Portal demo Tasks & Opportunities in this Salesforce Org.
// Usage: sf apex run --file scripts/reset-uc7-demo-org.apex
List<Task> uc7Tasks = [
    SELECT Id, Subject
    FROM Task
    WHERE Subject LIKE '[REQ-%' OR Subject LIKE '%[UC7-%'
];
if (!uc7Tasks.isEmpty()) {
    delete uc7Tasks;
}

List<Opportunity> uc7Opps = [
    SELECT Id, Name
    FROM Opportunity
    WHERE Name LIKE '[PRJ-%' OR Name LIKE '%[UC7]%'
];
if (!uc7Opps.isEmpty()) {
    delete uc7Opps;
}

System.debug('DELETED_UC7_TASKS=' + uc7Tasks.size() + ', DELETED_UC7_OPPS=' + uc7Opps.size());
