import { gitEvidenceLabel, type GitTicketReport } from '../shared/git-proof';
import { taskCaption } from '../shared/task-code';

export function GitDeliveryReport({report}:{report:GitTicketReport[]}){
  return <section className="panel" aria-labelledby="github-proofs">
    <h2 id="github-proofs">Preuves Git et livraison</h2>
    <p>Les preuves viennent des liens du ticket et du code du ticket cité dans les titres GitHub ou GitLab. Un commit observé ne suffit pas à valider la livraison.</p>
    {!report.length&&<p className="empty">Aucune preuve liée. Colle un lien de commit, de PR ou de CI dans la preuve du ticket. Pour un lien externe, utilise « Test : » ou « Aperçu : ».</p>}
    {report.map(ticket=><article className="repo-row" key={ticket.taskId}>
      <div>
        <h3><code>{ticket.code}</code> · {taskCaption(ticket.title,ticket.code)}</h3>
        <ul>{ticket.proofs.map(proof=><li key={proof.link}><a className="text-button" href={proof.link} target="_blank" rel="noreferrer">{proof.title}</a>{' · '}{gitEvidenceLabel(proof)}</li>)}</ul>
        {ticket.nextAction&&<p className="notice failure">{ticket.nextAction}</p>}
      </div>
    </article>)}
  </section>;
}
