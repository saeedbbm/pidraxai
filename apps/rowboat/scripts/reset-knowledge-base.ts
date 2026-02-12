/**
 * Reset Knowledge Base Script
 * 
 * Deletes all synced data from MongoDB and Qdrant, and resets sync states.
 * After running this, trigger fresh syncs from the dashboard or via API.
 * 
 * Usage: npx tsx scripts/reset-knowledge-base.ts
 */
import 'dotenv/config';
import { MongoClient } from 'mongodb';
import { QdrantClient } from '@qdrant/js-client-rest';

const projectId = '41bf81ea-4ea9-4442-a7fd-9a72ac72d1f7';

async function reset() {
    console.log('=== Resetting Knowledge Base ===\n');
    console.log(`Project: ${projectId}\n`);
    
    const mongoClient = new MongoClient(process.env.MONGODB_CONNECTION_STRING!);
    await mongoClient.connect();
    
    const qdrantClient = new QdrantClient({
        url: process.env.QDRANT_URL || 'http://localhost:6333',
        checkCompatibility: false,
    });
    
    const db = mongoClient.db();
    
    // 1. Delete all knowledge documents for this project
    console.log('1. Deleting knowledge documents from MongoDB...');
    const docsCollection = db.collection('knowledge_documents');
    const docCount = await docsCollection.countDocuments({ projectId });
    const docsResult = await docsCollection.deleteMany({ projectId });
    console.log(`   Deleted ${docsResult.deletedCount} documents (was ${docCount})`);
    
    // 2. Delete all knowledge entities for this project
    console.log('2. Deleting knowledge entities from MongoDB...');
    const entitiesCollection = db.collection('knowledge_entities');
    const entityCount = await entitiesCollection.countDocuments({ projectId });
    const entitiesResult = await entitiesCollection.deleteMany({ projectId });
    console.log(`   Deleted ${entitiesResult.deletedCount} entities (was ${entityCount})`);
    
    // 3. Delete all embeddings from Qdrant for this project
    console.log('3. Deleting embeddings from Qdrant...');
    try {
        const countBefore = await qdrantClient.count('knowledge_embeddings', {
            filter: {
                must: [{ key: 'projectId', match: { value: projectId } }]
            }
        });
        console.log(`   Found ${countBefore.count} embeddings to delete`);
        
        await qdrantClient.delete('knowledge_embeddings', {
            filter: {
                must: [{ key: 'projectId', match: { value: projectId } }]
            }
        });
        console.log(`   Deleted all embeddings for project`);
    } catch (e) {
        console.log(`   Error deleting embeddings: ${e}`);
    }
    
    // 4. Reset sync states
    console.log('4. Resetting sync states...');
    const syncStatesCollection = db.collection('sync_states');
    await syncStatesCollection.deleteMany({ projectId });
    console.log('   Deleted all sync states');
    
    console.log('\n=== Reset Complete ===');
    console.log('\nYou can now trigger a fresh sync from the dashboard or via API.');
    
    await mongoClient.close();
    process.exit(0);
}

reset().catch(console.error);
