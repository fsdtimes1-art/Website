import {useEffect,useState} from 'react'
import {getAlertSettings,setAlertSettings} from '../lib/api'
export default function Notifications(){
  const [settings,setSettings]=useState(null),[error,setError]=useState('')
  useEffect(()=>{getAlertSettings().then(setSettings).catch(()=>setError('Alerts unavailable'))},[])
  async function toggle(){
    try{
      if(settings.enabled){
        await setAlertSettings(null)
        setSettings({...settings,enabled:false})
        return
      }
      if(!window.isSecureContext || !('PushManager' in window))throw Error('Use a browser with push support over HTTPS.')
      if(await Notification.requestPermission()!=='granted')throw Error('Allow notifications in browser settings.')
      await navigator.serviceWorker.register('/ft-alerts.js')
      const reg=await navigator.serviceWorker.ready
      const subscription=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:settings.key})
      await setAlertSettings(subscription.toJSON())
      setSettings({...settings,enabled:true})
      setError('')
    }catch(err){setError(err.message)}
  }
  return <div style={{marginBottom:16,fontSize:13,color:'var(--gray-light)'}}>
    {settings?.key?<button type="button" className="btn-secondary" onClick={toggle}>{settings.enabled?'Turn off':'Enable'} order notifications for this session</button>:settings&&'Browser alerts are not configured for this environment.'}
    {error&&<p>{error}</p>}
  </div>
}
