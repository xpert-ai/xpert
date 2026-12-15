import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildSync } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const root = fileURLToPath(new URL('../', import.meta.url))
test('an independent view can render a custom catalog, canvas, inspector and expression without ChatKit', async () => {
  const { outputFiles, metafile } = buildSync({
    absWorkingDir: root,
    tsconfig: 'tsconfig.json',
    stdin: {
      loader: 'tsx',
      resolveDir: root,
      contents: `
 import {createRoot} from 'react-dom/client'
 import {useState} from 'react'
 import {WorkflowEditor,ReactFlowProvider,WorkflowBlock,WorkflowPanel,WorkflowPalette,WorkflowExpression,createWorkflowRegistry} from '@xpert-ai/shadcn-ui/workflow-editor'
 const registry=createWorkflowRegistry([{kind:'notify',label:'Notify',group:'Tasks',icon:null}])
 const types={workflow:WorkflowBlock}
 function TaskView(){
 const [items,setItems]=useState([])
 const [expression,change]=useState('Hi ')
 const [,select]=useState([])
 return <ReactFlowProvider>
 <WorkflowEditor nodes={items} edges={[]} nodeTypes={types} onPositions={()=>{}} onSelectionChange={select} minimap={false}/>
 {items.length?<WorkflowPanel title="Inspector" nodeWidth={220}>
 <WorkflowExpression value={expression} onChange={change} variables={[{path:'task.owner'}]} label="Recipient" insertLabel="Insert" labels={{search:'Find',empty:'Empty'}} />
 </WorkflowPanel>:<WorkflowPalette labels={{title:'Tasks',search:'Search',empty:'Empty'}} items={registry.list()} onClose={()=>{}} onPick={id=>setItems([{id,type:'workflow',position:{x:25,y:25},data:{title:registry.get(id).label,label:'Scheduled',outputs:[],icon:null}}])}/>}
 </ReactFlowProvider>}
 createRoot(document.querySelector('main')).render(<TaskView/>)
 `
    },
    write: false,
    metafile: true,
    bundle: true,
    jsx: 'automatic',
    alias: { '@': root + 'src' },
    define: { 'process.env.NODE_ENV': '"production"' }
  })
  assert.ok(!Object.keys(metafile.inputs).some((path) => path.includes('server-ai') || path.includes('plugin-sdk')))
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(5000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.setContent(
      '<style>main,[data-workflow-editor]{position:relative;height:400px;width:600px}</style><main></main>'
    )
    await page.addScriptTag({ content: outputFiles[0].text })
    await page.getByPlaceholder('Search').fill('notif')
    await page.getByRole('button', { name: 'Notify' }).click()
    await page.locator('.react-flow__node').getByText('Notify').waitFor()
    const box = page.getByRole('textbox', { name: 'Recipient' })
    await box.press('End')
    await page.getByRole('button', { name: 'Insert' }).click()
    await page.getByText('task.owner').click()
    assert.equal(await box.inputValue(), 'Hi {{task.owner}}')
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
})
