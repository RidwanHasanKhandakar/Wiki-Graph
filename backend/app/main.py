from datetime import date, datetime, timezone
from io import StringIO
import csv
import os
import sqlite3
from typing import Dict, Generator, Optional

from fastapi import Depends, FastAPI, HTTPException, Query, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from sqlalchemy import Column, DateTime, Float, ForeignKey, Integer, String, Text, create_engine, func
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker


DB_PATH = os.path.join(os.path.dirname(__file__), "..", "wiki_graph.db")
DATABASE_URL = f"sqlite:///{DB_PATH}"

engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False})
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)


class Base(DeclarativeBase):
    pass


class SessionModel(Base):
    __tablename__ = "sessions"

    id = Column(String, primary_key=True, index=True)
    name = Column(String, nullable=False)
    started_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    ended_at = Column(DateTime, nullable=True)


class ArticleModel(Base):
    __tablename__ = "articles"

    id = Column(Integer, primary_key=True, index=True)
    session_id = Column(String, ForeignKey("sessions.id"), nullable=False)
    title = Column(String, nullable=False)
    url = Column(String, nullable=True)
    first_visited_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    last_visited_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    visit_count = Column(Integer, default=1)
    total_active_seconds = Column(Float, default=0)
    reading_status = Column(String, default="unknown")
    completion_confidence = Column(Float, default=0)


class VisitModel(Base):
    __tablename__ = "visits"

    id = Column(Integer, primary_key=True, index=True)
    session_id = Column(String, ForeignKey("sessions.id"), nullable=False)
    article_id = Column(Integer, ForeignKey("articles.id"), nullable=False)
    previous_visit_id = Column(Integer, nullable=True)
    visited_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    left_at = Column(DateTime, nullable=True)
    active_seconds = Column(Float, default=0)
    scroll_percentage = Column(Float, default=0)
    completion_state = Column(String, default="unknown")
    completion_confidence = Column(Float, default=0)
    completion_source = Column(String, default="opening")
    tab_id = Column(String, nullable=True)
    previous_article_url = Column(String, nullable=True)
    navigation_type = Column(String, nullable=True)
    event_id = Column(String, nullable=True)


class ConnectionModel(Base):
    __tablename__ = "connections"

    id = Column(Integer, primary_key=True, index=True)
    session_id = Column(String, ForeignKey("sessions.id"), nullable=False)
    source_article_id = Column(Integer, ForeignKey("articles.id"), nullable=False)
    target_article_id = Column(Integer, ForeignKey("articles.id"), nullable=False)
    weight = Column(Integer, default=1)
    relationship_type = Column(String, default="navigation")
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


Base.metadata.create_all(bind=engine)


def migrate_visit_navigation_fields() -> None:
    with sqlite3.connect(DB_PATH) as connection:
        visit_columns = {
            row[1]
            for row in connection.execute("PRAGMA table_info(visits)").fetchall()
        }
        visit_migrations = {
            "tab_id": "ALTER TABLE visits ADD COLUMN tab_id TEXT",
            "previous_article_url": "ALTER TABLE visits ADD COLUMN previous_article_url TEXT",
            "navigation_type": "ALTER TABLE visits ADD COLUMN navigation_type TEXT",
            "event_id": "ALTER TABLE visits ADD COLUMN event_id TEXT",
        }
        for column_name, statement in visit_migrations.items():
            if column_name not in visit_columns:
                connection.execute(statement)

        connection.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS ux_visits_event_id "
            "ON visits(event_id) WHERE event_id IS NOT NULL"
        )
        connection.commit()


migrate_visit_navigation_fields()

app = FastAPI(title="WikiMind API", version="0.2.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class TrackVisitPayload(BaseModel):
    sessionId: str = "default"
    title: str = Field(min_length=1)
    url: str
    visitId: Optional[str] = None
    activeSeconds: float = Field(default=0, ge=0)
    scrollPercentage: float = Field(default=0, ge=0, le=100)
    completionState: Optional[str] = None
    tabId: Optional[int] = None
    previousArticleUrl: Optional[str] = None
    navigationType: Optional[str] = None
    eventId: Optional[str] = None


class StatusPayload(BaseModel):
    status: str


class ArticleTitlePayload(BaseModel):
    title: str = Field(min_length=1)


class SessionPayload(BaseModel):
    id: str
    name: Optional[str] = None


@app.get("/health")
def health() -> Dict[str, str]:
    return {"status": "ok"}


def get_or_create_session(db: Session, session_id: str) -> SessionModel:
    session = db.get(SessionModel, session_id)
    if session is None:
        session = SessionModel(id=session_id, name=session_id)
        db.add(session)
        db.flush()
    return session


@app.post("/api/sessions")
def create_session(payload: SessionPayload, db: Session = Depends(get_db)):
    session_id = payload.id.strip()
    if not session_id:
        raise HTTPException(status_code=422, detail="Session id cannot be empty")

    session = db.get(SessionModel, session_id)
    if session is None:
        session = SessionModel(id=session_id, name=(payload.name or session_id).strip())
        db.add(session)
        db.commit()
        db.refresh(session)
    return {"id": session.id, "name": session.name}


@app.post("/api/articles/track")
def track_article_compat(payload: TrackVisitPayload, db: Session = Depends(get_db)):
    return track_visit(payload, db)


@app.post("/api/visits/track")
def track_visit(payload: TrackVisitPayload, db: Session = Depends(get_db)):
    if payload.eventId:
        existing_visit = (
            db.query(VisitModel)
            .filter(VisitModel.event_id == payload.eventId)
            .first()
        )
        if existing_visit is not None:
            article = db.get(ArticleModel, existing_visit.article_id)
            return {
                "visit_id": existing_visit.id,
                "article_id": article.id if article else None,
                "title": article.title if article else payload.title.strip(),
                "url": article.url if article else payload.url,
                "session_id": existing_visit.session_id,
                "deduplicated": True,
            }

    session_id = payload.sessionId.strip() or "default"
    get_or_create_session(db, session_id)

    navigation_type = payload.navigationType
    if navigation_type not in {
        "navigation_click",
        "navigation_sequence",
        "same_session",
        "shared_topic",
        "manual",
    }:
        navigation_type = None

    article = (
        db.query(ArticleModel)
        .filter(ArticleModel.session_id == session_id)
        .filter(ArticleModel.url == payload.url)
        .first()
    )

    if article is None:
        article = ArticleModel(
            session_id=session_id,
            title=payload.title.strip(),
            url=payload.url,
            first_visited_at=utc_now(),
            last_visited_at=utc_now(),
            visit_count=1,
        )
        db.add(article)
        db.flush()
    else:
        article.title = payload.title.strip()
        article.visit_count = (article.visit_count or 0) + 1
        article.last_visited_at = utc_now()
        article.total_active_seconds = (article.total_active_seconds or 0) + payload.activeSeconds

    confidence = 0.0
    completion_state = "unknown"
    completion_source = "opening"

    if payload.completionState:
        allowed = {
            "completed_manual",
            "currently_reading",
            "unfinished_manual",
            "saved_for_later",
            "estimated_complete",
            "estimated_unfinished",
            "unknown",
        }
        if payload.completionState not in allowed:
            raise HTTPException(status_code=422, detail="Invalid completion state")
        completion_state = payload.completionState
        completion_source = "activity_signal"
        confidence = 0.75

    if payload.scrollPercentage >= 80 and payload.activeSeconds >= 45:
        completion_state = "estimated_complete"
        completion_source = "activity_signal"
        confidence = 0.75
    elif payload.activeSeconds > 0 and payload.activeSeconds < 15:
        completion_state = "estimated_unfinished"
        completion_source = "activity_signal"
        confidence = 0.55

    previous_visit = None
    if payload.tabId is not None:
        previous_visit = (
            db.query(VisitModel)
            .filter(VisitModel.session_id == session_id)
            .filter(VisitModel.tab_id == str(payload.tabId))
            .order_by(VisitModel.visited_at.desc(), VisitModel.id.desc())
            .first()
        )

    visit = VisitModel(
        session_id=session_id,
        article_id=article.id,
        previous_visit_id=previous_visit.id if previous_visit else None,
        visited_at=utc_now(),
        active_seconds=payload.activeSeconds,
        scroll_percentage=payload.scrollPercentage,
        completion_state=completion_state,
        completion_confidence=confidence,
        completion_source=completion_source,
        tab_id=str(payload.tabId) if payload.tabId is not None else None,
        previous_article_url=payload.previousArticleUrl,
        navigation_type=navigation_type,
        event_id=payload.eventId,
    )
    db.add(visit)
    db.flush()

    previous_article = None
    if payload.previousArticleUrl:
        previous_article = (
            db.query(ArticleModel)
            .filter(ArticleModel.session_id == session_id)
            .filter(ArticleModel.url == payload.previousArticleUrl)
            .first()
        )
    elif previous_visit is not None:
        previous_article = db.get(ArticleModel, previous_visit.article_id)

    if navigation_type in {"navigation_click", "navigation_sequence"} and previous_article is not None:
        if previous_article is not None and previous_article.id != article.id:
            connection = (
                db.query(ConnectionModel)
                .filter(ConnectionModel.session_id == session_id)
                .filter(ConnectionModel.source_article_id == previous_article.id)
                .filter(ConnectionModel.target_article_id == article.id)
                .filter(ConnectionModel.relationship_type == navigation_type)
                .first()
            )
            if connection is None:
                db.add(ConnectionModel(
                    session_id=session_id,
                    source_article_id=previous_article.id,
                    target_article_id=article.id,
                    weight=1,
                    relationship_type=navigation_type,
                ))
            else:
                connection.weight = (connection.weight or 0) + 1

    db.commit()
    db.refresh(visit)
    db.refresh(article)

    return {
        "visit_id": visit.id,
        "article_id": article.id,
        "title": article.title,
        "url": article.url,
        "session_id": session_id,
    }


@app.post("/api/visits/{visit_id}/finish")
def finish_visit(
    visit_id: int,
    activeSeconds: float = 0,
    scrollPercentage: float = 0,
    db: Session = Depends(get_db),
):
    visit = db.get(VisitModel, visit_id)
    if visit is None:
        raise HTTPException(status_code=404, detail="Visit not found")

    previous_active_seconds = visit.active_seconds or 0
    next_active_seconds = max(previous_active_seconds, activeSeconds)
    visit.left_at = utc_now()
    visit.active_seconds = next_active_seconds
    visit.scroll_percentage = max(0, min(100, scrollPercentage))

    if visit.scroll_percentage >= 80 and visit.active_seconds >= 45:
        visit.completion_state = "estimated_complete"
        visit.completion_confidence = 0.75
    elif visit.active_seconds > 0 and visit.active_seconds < 15:
        visit.completion_state = "estimated_unfinished"
        visit.completion_confidence = 0.55
    else:
        visit.completion_state = "unknown"
        visit.completion_confidence = 0
    visit.completion_source = "activity_signal"

    article = db.get(ArticleModel, visit.article_id)
    if article:
        article.total_active_seconds = (article.total_active_seconds or 0) + max(0, next_active_seconds - previous_active_seconds)
        article.completion_confidence = visit.completion_confidence
        if visit.completion_state in {"estimated_complete", "estimated_unfinished", "unknown"}:
            article.reading_status = visit.completion_state

    db.commit()
    return {"visit_id": visit.id, "completion_state": visit.completion_state}


@app.post("/api/articles/{article_id}/title")
def update_article_title(article_id: int, payload: ArticleTitlePayload, db: Session = Depends(get_db)):
    article = db.get(ArticleModel, article_id)
    if article is None:
        raise HTTPException(status_code=404, detail="Article not found")
    article.title = payload.title.strip()
    db.commit()
    return {"id": article.id, "title": article.title}


@app.post("/api/articles/{article_id}/status")
def set_article_status(article_id: int, payload: StatusPayload, db: Session = Depends(get_db)):
    article = db.get(ArticleModel, article_id)
    if article is None:
        raise HTTPException(status_code=404, detail="Article not found")

    allowed = {"completed", "currently_reading", "unfinished", "saved_for_later", "unknown"}
    if payload.status not in allowed:
        raise HTTPException(status_code=422, detail="Invalid reading status")

    article.reading_status = payload.status
    article.completion_confidence = 1.0 if payload.status != "unknown" else 0.0
    db.commit()
    return {"id": article.id, "reading_status": article.reading_status}


@app.get("/api/sessions")
def list_sessions(db: Session = Depends(get_db)):
    sessions = db.query(SessionModel).order_by(SessionModel.started_at.asc()).all()
    return {
        "sessions": [
            {"id": session.id, "name": session.name, "started_at": session.started_at.isoformat() if session.started_at else None}
            for session in sessions
        ]
    }


def assemble_journeys(records, confirmed_clicks, recorded_seconds_by_article):
    records_by_id = {
        visit.id: (visit, article, session)
        for visit, article, session in records
    }
    parent_by_visit = {}
    children_by_visit = {}

    for visit, article, session in records:
        if visit.tab_id is None or visit.previous_visit_id is None:
            continue
        parent_record = records_by_id.get(visit.previous_visit_id)
        if parent_record is None:
            continue

        parent_visit, parent_article, _ = parent_record
        if (
            parent_visit.tab_id is None
            or parent_visit.session_id != visit.session_id
            or str(parent_visit.tab_id) != str(visit.tab_id)
        ):
            continue

        parent_by_visit[visit.id] = parent_visit.id
        children_by_visit.setdefault(parent_visit.id, []).append(visit.id)

    for parent_id, child_ids in list(children_by_visit.items()):
        if len(child_ids) > 1:
            for child_id in child_ids:
                parent_by_visit.pop(child_id, None)
            children_by_visit.pop(parent_id)

    def build_journey(path):
        journey_visits = []
        for index, visit_id in enumerate(path):
            visit, article, session = records_by_id[visit_id]
            transition_type = None
            if index:
                parent_visit, parent_article, _ = records_by_id[path[index - 1]]
                has_confirmed_click = (
                    visit.navigation_type == "navigation_click"
                    and visit.previous_article_url == parent_article.url
                    and article.id != parent_article.id
                    and (
                        visit.session_id,
                        parent_article.id,
                        article.id,
                    ) in confirmed_clicks
                )
                transition_type = "confirmed_click" if has_confirmed_click else "inferred_sequence"

            journey_visits.append({
                "visitId": visit.id,
                "articleId": article.id,
                "title": article.title,
                "url": article.url,
                "visitedAt": visit.visited_at.isoformat() if visit.visited_at else None,
                "activeSeconds": visit.active_seconds or 0,
                "transitionType": transition_type,
                "navigationType": visit.navigation_type,
                "visitCount": article.visit_count or 0,
                "readingStatus": article.reading_status or "unknown",
                "recordedSeconds": recorded_seconds_by_article.get(article.id, 0),
                "firstVisited": article.first_visited_at.isoformat() if article.first_visited_at else None,
                "lastVisited": article.last_visited_at.isoformat() if article.last_visited_at else None,
            })

        first = journey_visits[0]
        last = journey_visits[-1]
        first_visit = records_by_id[path[0]][0]
        tab_id = first_visit.tab_id
        article_ids = {visit["articleId"] for visit in journey_visits}
        return {
            "id": f"{first_visit.session_id}:{tab_id or 'unknown'}:{path[0]}:{path[-1]}",
            "sessionId": first_visit.session_id,
            "sessionName": records_by_id[path[0]][2].name if records_by_id[path[0]][2] else first_visit.session_id,
            "tabId": tab_id,
            "tabScoped": tab_id is not None,
            "sessionDate": first["visitedAt"][:10] if first["visitedAt"] else None,
            "startedAt": first["visitedAt"],
            "endedAt": last["visitedAt"],
            "startArticle": first["title"],
            "finalArticle": last["title"],
            "articleCount": len(article_ids),
            "visitEvents": len(journey_visits),
            "activeSeconds": sum(visit["activeSeconds"] for visit in journey_visits),
            "visits": journey_visits,
        }

    root_ids = sorted(
        (visit_id for visit_id in records_by_id if visit_id not in parent_by_visit),
        key=lambda visit_id: (
            records_by_id[visit_id][0].visited_at or datetime.min,
            visit_id,
        ),
    )
    journeys = []
    visited_ids = set()

    for root_id in root_ids:
        if root_id in visited_ids:
            continue
        path = []
        current_id = root_id
        while current_id is not None and current_id not in visited_ids:
            path.append(current_id)
            visited_ids.add(current_id)
            children = children_by_visit.get(current_id, [])
            current_id = children[0] if children else None
        journeys.append(build_journey(path))

    for visit_id in records_by_id:
        if visit_id not in visited_ids:
            journeys.append(build_journey([visit_id]))

    return journeys


@app.get("/api/journeys")
def get_journeys(
    session_id: Optional[str] = Query(default=None),
    journey_date: Optional[date] = Query(default=None, alias="date"),
    db: Session = Depends(get_db),
):
    visit_query = (
        db.query(VisitModel, ArticleModel, SessionModel)
        .join(ArticleModel, ArticleModel.id == VisitModel.article_id)
        .outerjoin(SessionModel, SessionModel.id == VisitModel.session_id)
        .order_by(VisitModel.visited_at.asc(), VisitModel.id.asc())
    )
    if session_id:
        visit_query = visit_query.filter(VisitModel.session_id == session_id)
    records = visit_query.all()

    connection_query = db.query(
        ConnectionModel.session_id,
        ConnectionModel.source_article_id,
        ConnectionModel.target_article_id,
    ).filter(ConnectionModel.relationship_type == "navigation_click")
    if session_id:
        connection_query = connection_query.filter(ConnectionModel.session_id == session_id)
    confirmed_clicks = {
        (session, source, target)
        for session, source, target in connection_query.all()
    }

    recorded_seconds_by_article = {}
    for visit, article, _ in records:
        recorded_seconds_by_article[article.id] = (
            recorded_seconds_by_article.get(article.id, 0) + (visit.active_seconds or 0)
        )

    journeys = assemble_journeys(records, confirmed_clicks, recorded_seconds_by_article)
    if journey_date:
        journeys = [
            journey for journey in journeys
            if journey["sessionDate"] == journey_date.isoformat()
        ]

    return {
        "session_id": session_id or "all",
        "date": journey_date.isoformat() if journey_date else None,
        "journeys": journeys,
        "stats": {
            "journeys": len(journeys),
            "visits": sum(journey["visitEvents"] for journey in journeys),
        },
    }


@app.get("/api/graph")
def get_graph(
    session_id: Optional[str] = Query(default=None),
    status: Optional[str] = None,
    db: Session = Depends(get_db),
):
    article_query = db.query(ArticleModel)
    if session_id:
        article_query = article_query.filter(ArticleModel.session_id == session_id)
    if status:
        article_query = article_query.filter(ArticleModel.reading_status == status)
    articles = article_query.order_by(ArticleModel.last_visited_at.asc()).all()
    article_ids = {article.id for article in articles}

    connection_query = db.query(ConnectionModel)
    if session_id:
        connection_query = connection_query.filter(ConnectionModel.session_id == session_id)
    connections = connection_query.order_by(ConnectionModel.created_at.asc()).all()
    recorded_seconds_by_article = {}
    if article_ids:
        recorded_seconds_by_article = dict(
            db.query(
                VisitModel.article_id,
                func.coalesce(func.sum(VisitModel.active_seconds), 0),
            )
            .filter(VisitModel.article_id.in_(article_ids))
            .group_by(VisitModel.article_id)
            .all()
        )

    nodes = [
        {
            "id": article.id,
            "label": article.title,
            "url": article.url,
            "visitCount": article.visit_count or 1,
            "activeSeconds": article.total_active_seconds or 0,
            "recordedSeconds": recorded_seconds_by_article.get(article.id, 0),
            "readingStatus": article.reading_status or "unknown",
            "firstVisited": article.first_visited_at.isoformat() if article.first_visited_at else None,
            "lastVisited": article.last_visited_at.isoformat() if article.last_visited_at else None,
        }
        for article in articles
    ]
    edges = [
        {
            "id": connection.id,
            "source": connection.source_article_id,
            "target": connection.target_article_id,
            "weight": connection.weight or 1,
            "relationshipType": connection.relationship_type,
        }
        for connection in connections
        if connection.source_article_id in article_ids and connection.target_article_id in article_ids
    ]

    total_time = sum(article.total_active_seconds or 0 for article in articles)
    return {
        "session_id": session_id or "all",
        "nodes": nodes,
        "edges": edges,
        "stats": {
            "articles": len(nodes),
            "connections": len(edges),
            "visits": sum(article.visit_count or 1 for article in articles),
            "estimatedReadingSeconds": int(total_time),
        },
    }


@app.get("/api/export/json")
def export_json(db: Session = Depends(get_db)):
    articles = db.query(ArticleModel).order_by(ArticleModel.last_visited_at.desc()).all()
    visits = db.query(VisitModel).order_by(VisitModel.visited_at.asc()).all()
    sessions = db.query(SessionModel).order_by(SessionModel.started_at.asc()).all()
    payload = {
        "exported_at": utc_now().isoformat(),
        "sessions": [{"id": s.id, "name": s.name} for s in sessions],
        "articles": [
            {
                "id": a.id,
                "session_id": a.session_id,
                "title": a.title,
                "url": a.url,
                "visit_count": a.visit_count,
                "reading_status": a.reading_status,
                "total_active_seconds": a.total_active_seconds,
            }
            for a in articles
        ],
        "visits": [
            {
                "id": v.id,
                "session_id": v.session_id,
                "article_id": v.article_id,
                "visited_at": v.visited_at.isoformat() if v.visited_at else None,
                "active_seconds": v.active_seconds,
                "scroll_percentage": v.scroll_percentage,
                "completion_state": v.completion_state,
            }
            for v in visits
        ],
    }
    return payload


@app.get("/api/export/csv")
def export_csv(db: Session = Depends(get_db)):
    visits = db.query(VisitModel).order_by(VisitModel.visited_at.asc()).all()
    output = StringIO()
    writer = csv.writer(output)
    writer.writerow(["visit_id", "session_id", "article_id", "title", "url", "visited_at", "active_seconds", "scroll_percentage", "completion_state"])
    for visit in visits:
        article = db.get(ArticleModel, visit.article_id)
        writer.writerow([
            visit.id,
            visit.session_id,
            visit.article_id,
            article.title if article else "",
            article.url if article else "",
            visit.visited_at.isoformat() if visit.visited_at else "",
            visit.active_seconds,
            visit.scroll_percentage,
            visit.completion_state,
        ])
    return Response(content=output.getvalue(), media_type="text/csv")


@app.delete("/api/data")
def clear_data(db: Session = Depends(get_db)):
    db.query(ConnectionModel).delete()
    db.query(VisitModel).delete()
    db.query(ArticleModel).delete()
    db.query(SessionModel).delete()
    db.commit()
    return {"cleared": True}
